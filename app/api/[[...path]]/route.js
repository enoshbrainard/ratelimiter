import { NextResponse } from 'next/server';
import { MongoClient } from 'mongodb';
import { v4 as uuidv4 } from 'uuid';

// ----------------------- MongoDB Connection (singleton) -----------------------
let cachedClient = null;
let cachedDb = null;

async function getDb() {
  if (cachedDb) return cachedDb;
  const client = new MongoClient(process.env.MONGO_URL, {
    serverSelectionTimeoutMS: 8000,
  });
  await client.connect();
  cachedClient = client;
  cachedDb = client.db(process.env.DB_NAME || 'rate_limiter_simulator');
  return cachedDb;
}

// ----------------------- In-memory state (O(1) ops) -----------------------
// We use in-memory maps for the actual algorithm state to ensure O(1) ops.
// Mongo is used only for persistence of request-history (for UI history).
// State maps survive across hot-reloads using globalThis.
const g = globalThis;
if (!g.__rateLimiterState) {
  g.__rateLimiterState = {
    // Sliding window: userId|configKey -> { deque: number[] (timestamps in ms) }
    sliding: new Map(),
    // Token bucket: userId|configKey -> { tokens: number, lastRefill: number }
    tokenBucket: new Map(),
    // Idempotency: requestId -> { result, expiresAt }
    idempotency: new Map(),
  };
}
const STATE = g.__rateLimiterState;

// Periodically clean idempotency cache (lightweight)
function cleanIdempotency() {
  const now = Date.now();
  for (const [k, v] of STATE.idempotency) {
    if (v.expiresAt < now) STATE.idempotency.delete(k);
  }
}

// ----------------------- Sliding Window (O(1) amortized) -----------------------
// Use a deque (array) of timestamps. We pop from the front while older than window.
// Each request does at most O(k) cleanup but amortized O(1) per request.
function slidingWindowCheck(stateKey, maxRequests, windowMs) {
  const now = Date.now();
  let entry = STATE.sliding.get(stateKey);
  if (!entry) {
    entry = { deque: [] };
    STATE.sliding.set(stateKey, entry);
  }
  const cutoff = now - windowMs;
  // Remove expired timestamps from the front
  while (entry.deque.length > 0 && entry.deque[0] <= cutoff) {
    entry.deque.shift();
  }
  const currentCount = entry.deque.length;
  if (currentCount < maxRequests) {
    entry.deque.push(now);
    const remaining = maxRequests - entry.deque.length;
    // resetTime: when oldest request expires
    const resetTime = entry.deque[0] + windowMs;
    return {
      allowed: true,
      remaining,
      resetTime,
      currentCount: entry.deque.length,
      now,
    };
  } else {
    const resetTime = entry.deque[0] + windowMs;
    return {
      allowed: false,
      remaining: 0,
      resetTime,
      currentCount,
      now,
    };
  }
}

// ----------------------- Token Bucket (O(1)) -----------------------
function tokenBucketCheck(stateKey, capacity, windowMs) {
  const now = Date.now();
  // Refill rate: capacity per window
  const refillRatePerMs = capacity / windowMs;
  let entry = STATE.tokenBucket.get(stateKey);
  if (!entry) {
    entry = { tokens: capacity, lastRefill: now };
    STATE.tokenBucket.set(stateKey, entry);
  }
  // Refill
  const elapsed = now - entry.lastRefill;
  if (elapsed > 0) {
    entry.tokens = Math.min(capacity, entry.tokens + elapsed * refillRatePerMs);
    entry.lastRefill = now;
  }
  if (entry.tokens >= 1) {
    entry.tokens -= 1;
    const remaining = Math.floor(entry.tokens);
    // resetTime: time until bucket is full again
    const tokensNeeded = capacity - entry.tokens;
    const resetTime = now + tokensNeeded / refillRatePerMs;
    return { allowed: true, remaining, resetTime, currentCount: capacity - remaining, now };
  } else {
    // Time until at least 1 token is available
    const tokensNeeded = 1 - entry.tokens;
    const resetTime = now + tokensNeeded / refillRatePerMs;
    return { allowed: false, remaining: 0, resetTime, currentCount: capacity, now };
  }
}

// ----------------------- Helpers -----------------------
function makeStateKey(userId, algorithm, maxRequests, windowMs) {
  return `${algorithm}:${userId}:${maxRequests}:${windowMs}`;
}

async function persistRequest(db, doc) {
  try {
    await db.collection('request_history').insertOne(doc);
  } catch (e) {
    // Don't crash on persistence errors
    console.error('persistRequest error', e?.message);
  }
}

// ----------------------- Route Handlers -----------------------
export async function GET(request, { params }) {
  const path = params?.path || [];
  const route = '/' + path.join('/');

  if (route === '/' || route === '/health') {
    return NextResponse.json({ ok: true, service: 'rate-limiter-simulator' });
  }

  if (route === '/history') {
    try {
      const url = new URL(request.url);
      const userId = url.searchParams.get('userId');
      const algorithm = url.searchParams.get('algorithm');
      const limit = Math.min(parseInt(url.searchParams.get('limit') || '50', 10), 200);
      const db = await getDb();
      const query = {};
      if (userId) query.userId = userId;
      if (algorithm) query.algorithm = algorithm;
      const items = await db
        .collection('request_history')
        .find(query)
        .sort({ ts: -1 })
        .limit(limit)
        .toArray();
      return NextResponse.json({ items: items.map(({ _id, ...rest }) => rest) });
    } catch (e) {
      return NextResponse.json({ error: e.message }, { status: 500 });
    }
  }

  if (route === '/state') {
    // Live snapshot of in-memory state for a user/algorithm/config
    try {
      const url = new URL(request.url);
      const userId = url.searchParams.get('userId');
      const algorithm = url.searchParams.get('algorithm') || 'sliding';
      const maxRequests = parseInt(url.searchParams.get('maxRequests') || '5', 10);
      const windowMs = parseInt(url.searchParams.get('windowMs') || '10000', 10);
      if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });
      const stateKey = makeStateKey(userId, algorithm, maxRequests, windowMs);
      const now = Date.now();
      if (algorithm === 'sliding') {
        const entry = STATE.sliding.get(stateKey);
        if (!entry) {
          return NextResponse.json({
            algorithm,
            remaining: maxRequests,
            currentCount: 0,
            resetTime: null,
            now,
          });
        }
        const cutoff = now - windowMs;
        while (entry.deque.length > 0 && entry.deque[0] <= cutoff) entry.deque.shift();
        const currentCount = entry.deque.length;
        const remaining = Math.max(0, maxRequests - currentCount);
        const resetTime = entry.deque[0] ? entry.deque[0] + windowMs : null;
        return NextResponse.json({ algorithm, remaining, currentCount, resetTime, now });
      } else {
        const entry = STATE.tokenBucket.get(stateKey);
        if (!entry) {
          return NextResponse.json({
            algorithm,
            remaining: maxRequests,
            currentCount: 0,
            resetTime: null,
            now,
          });
        }
        const refillRatePerMs = maxRequests / windowMs;
        const elapsed = now - entry.lastRefill;
        const projectedTokens = Math.min(maxRequests, entry.tokens + elapsed * refillRatePerMs);
        const remaining = Math.floor(projectedTokens);
        const tokensNeeded = maxRequests - projectedTokens;
        const resetTime = tokensNeeded > 0 ? now + tokensNeeded / refillRatePerMs : now;
        return NextResponse.json({
          algorithm,
          remaining,
          currentCount: maxRequests - remaining,
          resetTime,
          now,
        });
      }
    } catch (e) {
      return NextResponse.json({ error: e.message }, { status: 500 });
    }
  }

  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}

function snapshotForUser(userId, algorithm, maxRequests, windowMs) {
  const stateKey = makeStateKey(userId, algorithm, maxRequests, windowMs);
  const now = Date.now();
  if (algorithm === 'sliding') {
    const entry = STATE.sliding.get(stateKey);
    if (!entry) {
      return { userId, remaining: maxRequests, currentCount: 0, resetTime: null, now };
    }
    const cutoff = now - windowMs;
    while (entry.deque.length > 0 && entry.deque[0] <= cutoff) entry.deque.shift();
    const currentCount = entry.deque.length;
    const remaining = Math.max(0, maxRequests - currentCount);
    const resetTime = entry.deque[0] ? entry.deque[0] + windowMs : null;
    return { userId, remaining, currentCount, resetTime, now };
  } else {
    const entry = STATE.tokenBucket.get(stateKey);
    if (!entry) {
      return { userId, remaining: maxRequests, currentCount: 0, resetTime: null, now };
    }
    const refillRatePerMs = maxRequests / windowMs;
    const elapsed = now - entry.lastRefill;
    const projectedTokens = Math.min(maxRequests, entry.tokens + elapsed * refillRatePerMs);
    const remaining = Math.floor(projectedTokens);
    const tokensNeeded = maxRequests - projectedTokens;
    const resetTime = tokensNeeded > 0 ? now + tokensNeeded / refillRatePerMs : now;
    return { userId, remaining, currentCount: maxRequests - remaining, resetTime, now };
  }
}

export async function POST(request, { params }) {
  const path = params?.path || [];
  const route = '/' + path.join('/');

  if (route === '/request') {
    try {
      const body = await request.json();
      const userId = (body.userId || '').toString().trim();
      const algorithm = (body.algorithm || 'sliding').toString();
      const maxRequests = parseInt(body.maxRequests ?? 5, 10);
      const windowSeconds = parseInt(body.windowSeconds ?? 10, 10);
      const requestId = body.requestId || null; // for idempotency

      if (!userId) {
        return NextResponse.json({ error: 'userId is required' }, { status: 400 });
      }
      if (!['sliding', 'tokenBucket'].includes(algorithm)) {
        return NextResponse.json({ error: 'invalid algorithm' }, { status: 400 });
      }
      if (maxRequests <= 0 || windowSeconds <= 0) {
        return NextResponse.json(
          { error: 'maxRequests and windowSeconds must be > 0' },
          { status: 400 }
        );
      }

      const windowMs = windowSeconds * 1000;

      // Idempotency: if a requestId was supplied and we have a cached result, return it.
      if (requestId) {
        cleanIdempotency();
        const cached = STATE.idempotency.get(requestId);
        if (cached) {
          return NextResponse.json({ ...cached.result, idempotent: true });
        }
      }

      const stateKey = makeStateKey(userId, algorithm, maxRequests, windowMs);
      const result =
        algorithm === 'sliding'
          ? slidingWindowCheck(stateKey, maxRequests, windowMs)
          : tokenBucketCheck(stateKey, maxRequests, windowMs);

      const responsePayload = {
        allowed: result.allowed,
        remaining: result.remaining,
        resetTime: Math.round(result.resetTime),
        currentCount: result.currentCount,
        algorithm,
        userId,
        config: { maxRequests, windowSeconds },
        timestamp: result.now,
      };

      // Persist history (async; don't block response too long)
      const historyDoc = {
        id: uuidv4(),
        userId,
        algorithm,
        allowed: result.allowed,
        remaining: result.remaining,
        currentCount: result.currentCount,
        ts: result.now,
        resetTime: Math.round(result.resetTime),
        config: { maxRequests, windowSeconds },
      };
      try {
        const db = await getDb();
        await persistRequest(db, historyDoc);
      } catch (e) {
        console.error('mongo persist failed', e?.message);
      }

      // Cache idempotency for 60s
      if (requestId) {
        STATE.idempotency.set(requestId, {
          result: responsePayload,
          expiresAt: Date.now() + 60_000,
        });
      }

      return NextResponse.json(responsePayload);
    } catch (e) {
      return NextResponse.json({ error: e.message }, { status: 500 });
    }
  }

  if (route === '/state/bulk') {
    try {
      const body = await request.json();
      const users = Array.isArray(body.users) ? body.users : [];
      const algorithm = (body.algorithm || 'sliding').toString();
      const maxRequests = parseInt(body.maxRequests ?? 5, 10);
      const windowSeconds = parseInt(body.windowSeconds ?? 10, 10);
      const windowMs = windowSeconds * 1000;
      const result = users.map((u) => snapshotForUser(u, algorithm, maxRequests, windowMs));
      return NextResponse.json({ items: result, algorithm, config: { maxRequests, windowSeconds } });
    } catch (e) {
      return NextResponse.json({ error: e.message }, { status: 500 });
    }
  }

  if (route === '/reset') {
    try {
      const body = await request.json();
      const userId = (body.userId || '').toString().trim();
      const algorithm = (body.algorithm || 'sliding').toString();
      const maxRequests = parseInt(body.maxRequests ?? 5, 10);
      const windowSeconds = parseInt(body.windowSeconds ?? 10, 10);
      const windowMs = windowSeconds * 1000;
      const stateKey = makeStateKey(userId, algorithm, maxRequests, windowMs);
      if (algorithm === 'sliding') STATE.sliding.delete(stateKey);
      else STATE.tokenBucket.delete(stateKey);

      // Optionally clear history for this user
      if (body.clearHistory) {
        const db = await getDb();
        await db.collection('request_history').deleteMany({ userId });
      }
      return NextResponse.json({ ok: true });
    } catch (e) {
      return NextResponse.json({ error: e.message }, { status: 500 });
    }
  }

  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}
