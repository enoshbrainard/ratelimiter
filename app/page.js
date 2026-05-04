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
  Plus,
  X,
  Users,
  TrendingUp,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Flame,
} from 'lucide-react';

function formatTime(ts) {
  if (!ts) return '-';
  const d = new Date(ts);
  return (
    d.toLocaleTimeString(undefined, { hour12: false }) +
    '.' +
    String(d.getMilliseconds()).padStart(3, '0')
  );
}

function useTick(intervalMs = 200) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

const DEFAULT_USERS = ['alice', 'bob', 'charlie'];
const SAMPLE_NAMES = [
  'alice', 'bob', 'charlie', 'dave', 'erin', 'frank',
  'grace', 'heidi', 'ivan', 'judy', 'kate', 'leo',
];

function CircularProgress({ value, max, size = 84, stroke = 8, allowed = true }) {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = c * pct;
  const color = !allowed ? '#f43f5e' : pct > 0.5 ? '#10b981' : pct > 0.2 ? '#f59e0b' : '#ef4444';
  return (
    <svg width={size} height={size} className="-rotate-90">
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke="currentColor"
        strokeOpacity={0.12}
        strokeWidth={stroke}
        fill="none"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke={color}
        strokeWidth={stroke}
        fill="none"
        strokeDasharray={`${dash} ${c - dash}`}
        strokeLinecap="round"
        style={{ transition: 'stroke-dasharray 300ms ease, stroke 200ms ease' }}
      />
    </svg>
  );
}

function Sparkline({ items, max = 16 }) {
  // items: [{allowed:boolean}], oldest -> newest
  const cells = items.slice(-max);
  const padded = [...Array(Math.max(0, max - cells.length)).fill(null), ...cells];
  return (
    <div className="flex items-end gap-[2px] h-6">
      {padded.map((c, i) => (
        <div
          key={i}
          className={
            'w-[6px] rounded-sm transition-all ' +
            (c == null
              ? 'h-2 bg-muted'
              : c.allowed
              ? 'h-6 bg-emerald-500/80'
              : 'h-3 bg-rose-500/80')
          }
          title={c == null ? '' : c.allowed ? 'Allowed' : 'Blocked'}
        />
      ))}
    </div>
  );
}

export default function App() {
  const [algorithm, setAlgorithm] = useState('sliding');
  const [maxRequests, setMaxRequests] = useState(5);
  const [windowSeconds, setWindowSeconds] = useState(10);
  const [users, setUsers] = useState(DEFAULT_USERS);
  const [newUser, setNewUser] = useState('');
  const [statesByUser, setStatesByUser] = useState({}); // userId -> {remaining,currentCount,resetTime}
  const [historyByUser, setHistoryByUser] = useState({}); // userId -> [items]
  const [activity, setActivity] = useState([]); // global stream
  const [sendingFor, setSendingFor] = useState({}); // guard map
  const tick = useTick(200);

  const inFlightGlobal = useRef(false);

  // Aggregate stats from current activity stream (this session)
  const stats = useMemo(() => {
    let allowed = 0;
    let blocked = 0;
    activity.forEach((a) => (a.allowed ? allowed++ : blocked++));
    const total = allowed + blocked;
    const successRate = total > 0 ? Math.round((allowed / total) * 100) : 0;
    return { allowed, blocked, total, successRate };
  }, [activity]);

  // Bulk state polling for all users
  useEffect(() => {
    let active = true;
    const poll = async () => {
      if (users.length === 0) return;
      try {
        const res = await fetch('/api/state/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ users, algorithm, maxRequests, windowSeconds }),
        });
        const data = await res.json();
        if (active && Array.isArray(data.items)) {
          const map = {};
          data.items.forEach((it) => {
            map[it.userId] = {
              remaining: it.remaining,
              currentCount: it.currentCount,
              resetTime: it.resetTime,
            };
          });
          setStatesByUser(map);
        }
      } catch (e) {
        // ignore
      }
    };
    poll();
    const id = setInterval(poll, 500);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [users, algorithm, maxRequests, windowSeconds]);

  // Load persisted history per user when users/algorithm changes
  useEffect(() => {
    let active = true;
    const load = async () => {
      const result = {};
      await Promise.all(
        users.map(async (u) => {
          try {
            const params = new URLSearchParams({ userId: u, algorithm, limit: '20' });
            const res = await fetch(`/api/history?${params.toString()}`);
            const data = await res.json();
            // history comes newest first; reverse so sparkline shows oldest->newest
            result[u] = Array.isArray(data.items) ? data.items.slice().reverse() : [];
          } catch (e) {
            result[u] = [];
          }
        })
      );
      if (active) setHistoryByUser(result);
    };
    load();
    return () => {
      active = false;
    };
  }, [users, algorithm]);

  const addUser = (name) => {
    const v = (name ?? newUser).toString().trim();
    if (!v) {
      toast.error('Enter a userId');
      return;
    }
    if (users.includes(v)) {
      toast.error('User already in list');
      return;
    }
    setUsers((prev) => [...prev, v]);
    setNewUser('');
  };

  const removeUser = (u) => {
    setUsers((prev) => prev.filter((x) => x !== u));
    setHistoryByUser((prev) => {
      const cp = { ...prev };
      delete cp[u];
      return cp;
    });
  };

  const sendRequest = async (userId) => {
    if (!userId) return;
    if (sendingFor[userId]) return; // dedup per user
    setSendingFor((s) => ({ ...s, [userId]: true }));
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
        return;
      }
      setStatesByUser((prev) => ({
        ...prev,
        [userId]: {
          remaining: data.remaining,
          currentCount: data.currentCount,
          resetTime: data.resetTime,
        },
      }));
      const item = {
        id: requestId,
        userId: data.userId,
        algorithm: data.algorithm,
        allowed: data.allowed,
        remaining: data.remaining,
        currentCount: data.currentCount,
        ts: data.timestamp,
        resetTime: data.resetTime,
        config: data.config,
      };
      setHistoryByUser((prev) => ({
        ...prev,
        [userId]: [...(prev[userId] || []), item].slice(-30),
      }));
      setActivity((prev) => [item, ...prev].slice(0, 100));
      // No toast on every send for cleanliness; visual feedback is enough
    } catch (e) {
      toast.error('Request failed: ' + e.message);
    } finally {
      setSendingFor((s) => {
        const cp = { ...s };
        delete cp[userId];
        return cp;
      });
    }
  };

  const burstUser = async (userId, n = 5) => {
    for (let i = 0; i < n; i++) {
      // eslint-disable-next-line no-await-in-loop
      await sendRequest(userId);
    }
  };

  const burstAll = async (perUser = 3) => {
    if (inFlightGlobal.current) return;
    inFlightGlobal.current = true;
    try {
      // Round-robin so it feels like real concurrent traffic
      for (let r = 0; r < perUser; r++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.all(users.map((u) => sendRequest(u)));
      }
      toast.success(`Sent ${perUser} requests for ${users.length} user(s)`);
    } finally {
      inFlightGlobal.current = false;
    }
  };

  const randomFlood = async (count = 20) => {
    if (inFlightGlobal.current) return;
    inFlightGlobal.current = true;
    try {
      for (let i = 0; i < count; i++) {
        const u = users[Math.floor(Math.random() * users.length)];
        // eslint-disable-next-line no-await-in-loop
        await sendRequest(u);
      }
    } finally {
      inFlightGlobal.current = false;
    }
  };

  const resetUser = async (userId) => {
    try {
      await fetch('/api/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, algorithm, maxRequests, windowSeconds }),
      });
      toast.success(`Reset ${userId}`);
    } catch (e) {
      toast.error('Reset failed');
    }
  };

  const resetAll = async () => {
    await Promise.all(
      users.map((u) =>
        fetch('/api/reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: u,
            algorithm,
            maxRequests,
            windowSeconds,
            clearHistory: true,
          }),
        })
      )
    );
    setHistoryByUser({});
    setActivity([]);
    toast.success('All users reset');
  };

  return (
    <div className="min-h-screen relative bg-slate-50 dark:bg-slate-950">
      {/* Background pattern */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.4] dark:opacity-[0.15]"
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgb(15 23 42 / 0.07) 1px, transparent 0)',
          backgroundSize: '20px 20px',
        }}
      />
      <div className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 h-[400px] w-[800px] bg-gradient-to-r from-violet-500/20 via-fuchsia-500/20 to-cyan-500/20 blur-3xl" />

      <header className="relative border-b border-border/60 bg-background/70 backdrop-blur-xl sticky top-0 z-20">
        <div className="container py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-violet-600 to-fuchsia-600 text-white grid place-items-center shadow-lg shadow-violet-500/20">
              <Gauge className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-semibold tracking-tight flex items-center gap-2">
                Rate Limiter Lab
                <Badge variant="secondary" className="hidden sm:inline-flex h-5 gap-1 text-[10px]">
                  <Sparkles className="h-3 w-3" /> v2
                </Badge>
              </h1>
              <p className="text-[11px] sm:text-xs text-muted-foreground">
                Multi-user simulator · Sliding Window · Token Bucket · O(1)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden md:flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 shadow-sm">
              <span
                className={
                  'text-xs font-medium ' +
                  (algorithm === 'sliding' ? 'text-foreground' : 'text-muted-foreground')
                }
              >
                Sliding
              </span>
              <Switch
                checked={algorithm === 'tokenBucket'}
                onCheckedChange={(v) => setAlgorithm(v ? 'tokenBucket' : 'sliding')}
              />
              <span
                className={
                  'text-xs font-medium ' +
                  (algorithm === 'tokenBucket' ? 'text-foreground' : 'text-muted-foreground')
                }
              >
                Token Bucket
              </span>
            </div>
            <Badge variant="outline" className="gap-1 hidden sm:inline-flex">
              <Activity className="h-3 w-3 text-emerald-500" /> Live
            </Badge>
          </div>
        </div>
      </header>

      <main className="relative container py-6 lg:py-8 grid gap-6 lg:grid-cols-12">
        {/* Sidebar */}
        <aside className="lg:col-span-4 xl:col-span-3 space-y-4">
          <Card className="border-border/70">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Zap className="h-4 w-4 text-violet-500" /> Configuration
              </CardTitle>
              <CardDescription>Applied to every user.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="max" className="text-xs">Max requests</Label>
                  <Input
                    id="max"
                    type="number"
                    min={1}
                    value={maxRequests}
                    onChange={(e) =>
                      setMaxRequests(Math.max(1, parseInt(e.target.value || '1', 10)))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="win" className="text-xs">Window (sec)</Label>
                  <Input
                    id="win"
                    type="number"
                    min={1}
                    value={windowSeconds}
                    onChange={(e) =>
                      setWindowSeconds(Math.max(1, parseInt(e.target.value || '1', 10)))
                    }
                  />
                </div>
              </div>

              <div className="md:hidden flex items-center justify-between rounded-lg border border-border p-3">
                <div>
                  <p className="text-sm font-medium">Algorithm</p>
                  <p className="text-xs text-muted-foreground">
                    {algorithm === 'sliding' ? 'Sliding Window' : 'Token Bucket'}
                  </p>
                </div>
                <Switch
                  checked={algorithm === 'tokenBucket'}
                  onCheckedChange={(v) => setAlgorithm(v ? 'tokenBucket' : 'sliding')}
                />
              </div>

              <div className="rounded-lg border border-dashed border-border p-3 text-xs leading-relaxed text-muted-foreground bg-muted/30">
                {algorithm === 'sliding' ? (
                  <>Up to <span className="font-semibold text-foreground">{maxRequests}</span> requests in any rolling <span className="font-semibold text-foreground">{windowSeconds}s</span> window.</>
                ) : (
                  <>Bucket capacity <span className="font-semibold text-foreground">{maxRequests}</span>, refilled at <span className="font-semibold text-foreground">{(maxRequests / windowSeconds).toFixed(2)}</span> tokens/sec.</>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="border-border/70">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Users className="h-4 w-4 text-cyan-500" /> Users
                <Badge variant="secondary" className="ml-auto">{users.length}</Badge>
              </CardTitle>
              <CardDescription>Add or remove users to simulate.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex gap-2">
                <Input
                  placeholder="userId (e.g. user_42)"
                  value={newUser}
                  onChange={(e) => setNewUser(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') addUser();
                  }}
                />
                <Button onClick={() => addUser()} size="icon" className="shrink-0">
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SAMPLE_NAMES.filter((n) => !users.includes(n)).slice(0, 6).map((n) => (
                  <button
                    key={n}
                    onClick={() => addUser(n)}
                    className="text-[11px] px-2 py-0.5 rounded-full border border-dashed border-border text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  >
                    + {n}
                  </button>
                ))}
              </div>
              <Separator />
              <div className="space-y-2">
                <Button
                  variant="default"
                  size="sm"
                  className="w-full"
                  onClick={() => burstAll(3)}
                  disabled={users.length === 0}
                >
                  <Send className="h-3.5 w-3.5 mr-2" />
                  Send 3 / user ({users.length * 3})
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => randomFlood(20)}
                  disabled={users.length === 0}
                >
                  <Flame className="h-3.5 w-3.5 mr-2 text-orange-500" />
                  Random flood (20 reqs)
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full text-rose-500 hover:text-rose-500"
                  onClick={resetAll}
                  disabled={users.length === 0}
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-2" />
                  Reset all + history
                </Button>
              </div>
            </CardContent>
          </Card>
        </aside>

        {/* Main content */}
        <section className="lg:col-span-8 xl:col-span-9 space-y-6">
          {/* Stats */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard
              label="Total"
              value={stats.total}
              icon={<TrendingUp className="h-4 w-4" />}
              accent="from-slate-500/20 to-slate-500/0"
            />
            <StatCard
              label="Allowed"
              value={stats.allowed}
              icon={<ShieldCheck className="h-4 w-4 text-emerald-500" />}
              accent="from-emerald-500/20 to-emerald-500/0"
            />
            <StatCard
              label="Blocked"
              value={stats.blocked}
              icon={<ShieldAlert className="h-4 w-4 text-rose-500" />}
              accent="from-rose-500/20 to-rose-500/0"
            />
            <StatCard
              label="Success rate"
              value={stats.total > 0 ? `${stats.successRate}%` : '—'}
              icon={<Activity className="h-4 w-4 text-violet-500" />}
              accent="from-violet-500/20 to-violet-500/0"
            />
          </div>

          {/* User cards grid */}
          <Card className="border-border/70 overflow-hidden">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Users className="h-4 w-4 text-cyan-500" /> User Limiters
                  </CardTitle>
                  <CardDescription>Each card runs an independent rate limiter.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {users.length === 0 ? (
                <div className="text-sm text-muted-foreground py-12 text-center border border-dashed border-border rounded-lg">
                  Add a user to start simulating.
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
                  {users.map((u) => {
                    const s = statesByUser[u] || {
                      remaining: maxRequests,
                      currentCount: 0,
                      resetTime: null,
                    };
                    const remaining = s.remaining;
                    const resetIn = s.resetTime ? Math.max(0, s.resetTime - tick) : 0;
                    const allowed = remaining > 0;
                    const hist = historyByUser[u] || [];
                    const userAllowed = hist.filter((h) => h.allowed).length;
                    const userBlocked = hist.length - userAllowed;
                    return (
                      <div
                        key={u}
                        className={
                          'relative group rounded-xl border bg-card p-4 transition-all hover:shadow-md ' +
                          (allowed
                            ? 'border-border'
                            : 'border-rose-500/40 shadow-rose-500/10')
                        }
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <div className="h-7 w-7 rounded-md bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white text-xs font-semibold grid place-items-center">
                                {u.slice(0, 2).toUpperCase()}
                              </div>
                              <div className="font-medium text-sm truncate">{u}</div>
                            </div>
                            <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                              <span className="inline-flex items-center gap-1">
                                <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                                {userAllowed}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <XCircle className="h-3 w-3 text-rose-500" />
                                {userBlocked}
                              </span>
                            </div>
                          </div>
                          <button
                            onClick={() => removeUser(u)}
                            className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-rose-500 transition-opacity"
                            title="Remove"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>

                        <div className="mt-3 flex items-center gap-3">
                          <div className="relative">
                            <CircularProgress
                              value={remaining}
                              max={maxRequests}
                              allowed={allowed}
                            />
                            <div className="absolute inset-0 grid place-items-center">
                              <div className="text-center leading-tight">
                                <div className="text-lg font-bold tabular-nums">{remaining}</div>
                                <div className="text-[10px] text-muted-foreground">/ {maxRequests}</div>
                              </div>
                            </div>
                          </div>
                          <div className="flex-1 min-w-0 space-y-2">
                            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                              <Clock className="h-3 w-3" />
                              Resets in
                              <span className="font-mono font-medium text-foreground tabular-nums">
                                {(resetIn / 1000).toFixed(1)}s
                              </span>
                            </div>
                            <Sparkline items={hist} max={14} />
                            <Progress
                              value={(remaining / Math.max(1, maxRequests)) * 100}
                              className="h-1.5"
                            />
                          </div>
                        </div>

                        <div className="mt-3 grid grid-cols-3 gap-1.5">
                          <Button
                            size="sm"
                            onClick={() => sendRequest(u)}
                            className="col-span-2"
                            disabled={!!sendingFor[u]}
                          >
                            <Send className="h-3 w-3 mr-1.5" />
                            Send
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => burstUser(u, 5)}
                            disabled={!!sendingFor[u]}
                          >
                            <Flame className="h-3 w-3 mr-1 text-orange-500" /> ×5
                          </Button>
                        </div>
                        <button
                          onClick={() => resetUser(u)}
                          className="mt-2 w-full text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                        >
                          Reset limiter
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Activity feed */}
          <Card className="border-border/70">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="h-4 w-4 text-violet-500" /> Activity Feed
              </CardTitle>
              <CardDescription>Live stream of decisions across all users.</CardDescription>
            </CardHeader>
            <CardContent>
              <Tabs defaultValue="feed">
                <TabsList>
                  <TabsTrigger value="feed">Feed</TabsTrigger>
                  <TabsTrigger value="about">How it works</TabsTrigger>
                </TabsList>
                <TabsContent value="feed" className="mt-4">
                  <div className="rounded-lg border border-border">
                    <ScrollArea className="h-[320px]">
                      {activity.length === 0 ? (
                        <div className="p-10 text-center text-sm text-muted-foreground">
                          Click <span className="font-medium text-foreground">Send</span> on any
                          user card or use{' '}
                          <span className="font-medium text-foreground">Random flood</span> to
                          generate traffic.
                        </div>
                      ) : (
                        <ul className="divide-y divide-border">
                          {activity.map((h) => (
                            <li key={h.id} className="px-4 py-2.5 flex items-center gap-3">
                              <div
                                className={
                                  'h-7 w-7 rounded-md grid place-items-center shrink-0 ' +
                                  (h.allowed
                                    ? 'bg-emerald-500/10 text-emerald-600'
                                    : 'bg-rose-500/10 text-rose-600')
                                }
                              >
                                {h.allowed ? (
                                  <CheckCircle2 className="h-4 w-4" />
                                ) : (
                                  <XCircle className="h-4 w-4" />
                                )}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 text-sm">
                                  <span className="font-medium">
                                    {h.allowed ? 'Allowed' : 'Blocked'}
                                  </span>
                                  <span className="text-xs text-muted-foreground">·</span>
                                  <span className="text-xs font-mono">{h.userId}</span>
                                  <Badge variant="secondary" className="text-[10px] uppercase ml-auto">
                                    {h.algorithm === 'sliding' ? 'Sliding' : 'Bucket'}
                                  </Badge>
                                </div>
                                <div className="text-[11px] text-muted-foreground tabular-nums">
                                  {formatTime(h.ts)} · remaining {h.remaining}/
                                  {h.config?.maxRequests ?? maxRequests}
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
                    <strong>Sliding Window:</strong> Per-user deque of timestamps. On each
                    request, expired timestamps are evicted from the front; the count is then
                    checked against the limit. Amortized <code className="px-1 rounded bg-muted">O(1)</code> per request.
                  </p>
                  <p>
                    <strong>Token Bucket:</strong> Per-user bucket holding up to <em>capacity</em>{' '}
                    tokens, refilled linearly at <code className="px-1 rounded bg-muted">capacity/window</code>.
                    A request consumes 1 token if available. Strict <code className="px-1 rounded bg-muted">O(1)</code>.
                  </p>
                  <p className="text-muted-foreground">
                    Each user has an isolated limiter state. Duplicate calls are guarded
                    client-side (per-user in-flight ref) and server-side via a 60s idempotency
                    cache keyed by <code>requestId</code>.
                  </p>
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </section>
      </main>

      <footer className="relative container pb-8 pt-2 text-xs text-muted-foreground text-center">
        Next.js · MongoDB · Tailwind · shadcn/ui
      </footer>
    </div>
  );
}

function StatCard({ label, value, icon, accent }) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-border bg-card p-4">
      <div className={`absolute inset-0 bg-gradient-to-br ${accent} pointer-events-none`} />
      <div className="relative flex items-center justify-between">
        <div>
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground font-medium">
            {label}
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
        </div>
        <div className="h-9 w-9 rounded-lg bg-background/60 border border-border grid place-items-center">
          {icon}
        </div>
      </div>
    </div>
  );
}
