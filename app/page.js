'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import { Progress } from '@/components/ui/progress';
import { ScrollArea } from '@/components/ui/scroll-area';
import { toast } from 'sonner';
import {
  Activity,
  CheckCircle2,
  XCircle,
  Clock,
  Zap,
  Gauge,
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-react';

function formatTime(ts) {
  if (!ts) return '-';
  const d = new Date(ts);
  return d.toLocaleTimeString(undefined, { hour12: false }) +
    '.' + String(d.getMilliseconds()).padStart(3, '0');
}

function useCountdown(targetTs) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(id);
  }, []);
  if (!targetTs) return 0;
  return Math.max(0, targetTs - now);
}

const DEFAULT_USER = 'user_1';

export default function App() {
  const [userId, setUserId] = useState(DEFAULT_USER);
  const [algorithm, setAlgorithm] = useState('sliding'); // 'sliding' | 'tokenBucket'
  const [maxRequests, setMaxRequests] = useState(5);
  const [windowSeconds, setWindowSeconds] = useState(10);
  const [history, setHistory] = useState([]);
  const [snapshot, setSnapshot] = useState({ remaining: 5, currentCount: 0, resetTime: null });
  const [loading, setLoading] = useState(false);
  const inFlight = useRef(false);

  const remainingMs = useCountdown(snapshot?.resetTime);

  // Live state polling (every 500ms) to show 'remaining' updating in real time.
  useEffect(() => {
    let active = true;
    const fetchState = async () => {
      try {
        const params = new URLSearchParams({
          userId,
          algorithm,
          maxRequests: String(maxRequests),
          windowMs: String(windowSeconds * 1000),
        });
        const res = await fetch(`/api/state?${params.toString()}`);
        const data = await res.json();
        if (active && !data.error) {
          setSnapshot({
            remaining: data.remaining,
            currentCount: data.currentCount,
            resetTime: data.resetTime,
          });
        }
      } catch (e) {
        // ignore
      }
    };
    fetchState();
    const id = setInterval(fetchState, 500);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [userId, algorithm, maxRequests, windowSeconds]);

  // Load persisted history when userId/algorithm changes
  useEffect(() => {
    const loadHistory = async () => {
      try {
        const params = new URLSearchParams({ userId, algorithm, limit: '50' });
        const res = await fetch(`/api/history?${params.toString()}`);
        const data = await res.json();
        if (Array.isArray(data.items)) {
          setHistory(data.items);
        }
      } catch (e) {
        // ignore
      }
    };
    loadHistory();
  }, [userId, algorithm]);

  const sendRequest = async () => {
    if (!userId.trim()) {
      toast.error('Please enter a userId');
      return;
    }
    // Prevent duplicate concurrent calls
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    const requestId = `${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      const res = await fetch('/api/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          algorithm,
          maxRequests,
          windowSeconds,
          requestId,
        }),
      });
      const data = await res.json();
      if (data.error) {
        toast.error(data.error);
      } else {
        if (data.allowed) {
          toast.success(`Allowed · ${data.remaining} left`);
        } else {
          toast.error('Blocked by rate limiter');
        }
        setSnapshot({
          remaining: data.remaining,
          currentCount: data.currentCount,
          resetTime: data.resetTime,
        });
        setHistory((h) => [
          {
            id: requestId,
            userId: data.userId,
            algorithm: data.algorithm,
            allowed: data.allowed,
            remaining: data.remaining,
            currentCount: data.currentCount,
            ts: data.timestamp,
            resetTime: data.resetTime,
            config: data.config,
          },
          ...h,
        ].slice(0, 100));
      }
    } catch (e) {
      toast.error('Request failed: ' + e.message);
    } finally {
      setLoading(false);
      inFlight.current = false;
    }
  };

  const sendBurst = async (n) => {
    for (let i = 0; i < n; i++) {
      // sequential so we see the limiter in action
      // eslint-disable-next-line no-await-in-loop
      await sendRequest();
    }
  };

  const resetState = async (clearHistory = false) => {
    try {
      const res = await fetch('/api/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          algorithm,
          maxRequests,
          windowSeconds,
          clearHistory,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        toast.success(clearHistory ? 'Reset + history cleared' : 'Limiter state reset');
        if (clearHistory) setHistory([]);
      }
    } catch (e) {
      toast.error('Reset failed');
    }
  };

  const usagePct = useMemo(() => {
    if (!maxRequests) return 0;
    return Math.min(100, Math.round((snapshot.currentCount / maxRequests) * 100));
  }, [snapshot, maxRequests]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-slate-100 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950">
      <header className="border-b border-border bg-card/60 backdrop-blur sticky top-0 z-10">
        <div className="container py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-primary text-primary-foreground grid place-items-center shadow-sm">
              <Gauge className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight">Rate Limiter Simulator</h1>
              <p className="text-xs text-muted-foreground">
                Sliding Window · Token Bucket · O(1) ops
              </p>
            </div>
          </div>
          <Badge variant="secondary" className="hidden sm:inline-flex gap-1">
            <Activity className="h-3 w-3" /> Live
          </Badge>
        </div>
      </header>

      <main className="container py-8 grid gap-6 lg:grid-cols-3">
        {/* Left: Controls */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-primary" /> Controls
            </CardTitle>
            <CardDescription>Configure the simulator and send requests.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="userId">User ID</Label>
              <Input
                id="userId"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder="e.g. user_1"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="max">Max requests</Label>
                <Input
                  id="max"
                  type="number"
                  min={1}
                  value={maxRequests}
                  onChange={(e) => setMaxRequests(Math.max(1, parseInt(e.target.value || '1', 10)))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="win">Window (sec)</Label>
                <Input
                  id="win"
                  type="number"
                  min={1}
                  value={windowSeconds}
                  onChange={(e) => setWindowSeconds(Math.max(1, parseInt(e.target.value || '1', 10)))}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium">Algorithm</p>
                <p className="text-xs text-muted-foreground">
                  {algorithm === 'sliding' ? 'Sliding Window' : 'Token Bucket'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">Sliding</span>
                <Switch
                  checked={algorithm === 'tokenBucket'}
                  onCheckedChange={(v) => setAlgorithm(v ? 'tokenBucket' : 'sliding')}
                />
                <span className="text-xs text-muted-foreground">Bucket</span>
              </div>
            </div>

            <Separator />

            <div className="flex flex-col gap-2">
              <Button
                size="lg"
                onClick={sendRequest}
                disabled={loading}
                className="w-full"
              >
                <Send className="h-4 w-4 mr-2" />
                {loading ? 'Sending…' : 'Send Request'}
              </Button>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" onClick={() => sendBurst(5)} disabled={loading}>
                  Burst x5
                </Button>
                <Button variant="outline" onClick={() => sendBurst(10)} disabled={loading}>
                  Burst x10
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="ghost" onClick={() => resetState(false)}>
                  <RotateCcw className="h-4 w-4 mr-2" /> Reset limiter
                </Button>
                <Button variant="ghost" onClick={() => resetState(true)}>
                  <Trash2 className="h-4 w-4 mr-2" /> Clear history
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Middle: Status */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-primary" /> Live Status
            </CardTitle>
            <CardDescription>
              {algorithm === 'sliding'
                ? `Up to ${maxRequests} requests in any rolling ${windowSeconds}s window.`
                : `Bucket holds ${maxRequests} tokens, refilled at ${maxRequests}/${windowSeconds}s.`}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-xl border border-border p-4 bg-card">
                <div className="text-xs text-muted-foreground">Remaining</div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-4xl font-bold tracking-tight tabular-nums">
                    {snapshot.remaining}
                  </span>
                  <span className="text-sm text-muted-foreground">/ {maxRequests}</span>
                </div>
                <div className="mt-3">
                  <Progress value={100 - usagePct} />
                </div>
              </div>
              <div className="rounded-xl border border-border p-4 bg-card">
                <div className="text-xs text-muted-foreground flex items-center gap-1">
                  <Clock className="h-3 w-3" /> Reset In
                </div>
                <div className="mt-1 text-4xl font-bold tracking-tight tabular-nums">
                  {(remainingMs / 1000).toFixed(1)}
                  <span className="text-sm text-muted-foreground ml-1">s</span>
                </div>
                <div className="mt-2 text-xs text-muted-foreground">
                  at {formatTime(snapshot.resetTime)}
                </div>
              </div>
              <div className="rounded-xl border border-border p-4 bg-card">
                <div className="text-xs text-muted-foreground">Algorithm</div>
                <div className="mt-1 text-2xl font-semibold tracking-tight">
                  {algorithm === 'sliding' ? 'Sliding Window' : 'Token Bucket'}
                </div>
                <Badge variant="outline" className="mt-3">O(1) amortized</Badge>
              </div>
            </div>

            <Tabs defaultValue="history" className="w-full">
              <TabsList>
                <TabsTrigger value="history">History</TabsTrigger>
                <TabsTrigger value="about">How it works</TabsTrigger>
              </TabsList>
              <TabsContent value="history" className="mt-4">
                <div className="rounded-lg border border-border">
                  <ScrollArea className="h-[360px]">
                    {history.length === 0 ? (
                      <div className="p-8 text-center text-sm text-muted-foreground">
                        No requests yet. Hit “Send Request” to start.
                      </div>
                    ) : (
                      <ul className="divide-y divide-border">
                        {history.map((h) => (
                          <li key={h.id} className="px-4 py-3 flex items-center gap-3">
                            {h.allowed ? (
                              <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0" />
                            ) : (
                              <XCircle className="h-5 w-5 text-rose-500 shrink-0" />
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 text-sm">
                                <span className="font-medium">
                                  {h.allowed ? 'Allowed' : 'Blocked'}
                                </span>
                                <Badge variant="secondary" className="text-[10px] uppercase">
                                  {h.algorithm === 'sliding' ? 'Sliding' : 'Bucket'}
                                </Badge>
                                <span className="text-xs text-muted-foreground truncate">
                                  user: {h.userId}
                                </span>
                              </div>
                              <div className="text-xs text-muted-foreground tabular-nums">
                                {formatTime(h.ts)} · remaining {h.remaining}/{h.config?.maxRequests ?? maxRequests}
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </ScrollArea>
                </div>
              </TabsContent>
              <TabsContent value="about" className="mt-4 space-y-3 text-sm leading-relaxed">
                <p>
                  <strong>Sliding Window:</strong> A deque of timestamps per user. On each
                  request we evict timestamps older than the window from the front, then
                  check the count against the limit. Amortized O(1) per request.
                </p>
                <p>
                  <strong>Token Bucket:</strong> Each user has a bucket with a token count
                  and a last-refill time. Tokens refill linearly at rate
                  <code className="mx-1 px-1 rounded bg-muted">max/window</code>. A request
                  consumes 1 token if available. Strict O(1) per request.
                </p>
                <p className="text-muted-foreground">
                  Duplicate calls are guarded both client-side (in-flight ref) and server-side
                  (idempotency cache via <code>requestId</code>).
                </p>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </main>

      <footer className="container pb-8 pt-2 text-xs text-muted-foreground text-center">
        Built with Next.js · MongoDB · Tailwind · shadcn/ui
      </footer>
    </div>
  );
}
