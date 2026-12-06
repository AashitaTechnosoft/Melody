"use client";

import { useEffect, useState } from "react";
import { api, type AuthEventKind, type AuthMethod, type AuthStats } from "@/lib/api";
import { useMe } from "@/lib/data";
import { ErrorState } from "@/components/ApiState";
import { Card, Notice, PageHeader, PageSkeleton, Segmented } from "@/components/ui";

const METHODS: { method: AuthMethod; label: string }[] = [
  { method: "google", label: "Google" },
  { method: "email_code", label: "Email code" },
  { method: "passkey", label: "Passkey" },
  { method: "password", label: "Email + password" },
];
const RANGES = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
] as const;

const fmt = (n: number) => n.toLocaleString("en-IN");

/** Admins: how many people signed up and signed in, by day and by method (GET /api/admin/auth-stats). */
export function AdminScreen() {
  const me = useMe();
  const [range, setRange] = useState<(typeof RANGES)[number]["value"]>("30");
  const [stats, setStats] = useState<AuthStats | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tries, setTries] = useState(0);
  const admin = me.data?.admin === true;

  useEffect(() => {
    if (!admin) return;
    let gone = false;
    api.authStats(Number(range)).then(
      (s) => !gone && (setStats(s), setError(null)),
      (err) => !gone && setError(err),
    );
    return () => {
      gone = true;
    };
  }, [admin, range, tries]);

  if (!me.data) return me.error ? <ErrorState error={me.error} onRetry={me.reload} title="Couldn't load your account" /> : <PageSkeleton />;
  if (!admin) {
    return (
      <div className="mx-auto max-w-2xl">
        <PageHeader title="Sign-ups and sign-ins" />
        <Notice>Only admins can see this page. Sign in with an admin email (by Google or an email code).</Notice>
      </div>
    );
  }
  if (error) return <ErrorState error={error} onRetry={() => (setError(null), setTries((t) => t + 1))} title="Couldn't load the counts" />;
  if (!stats) return <PageSkeleton />;

  const total = (kind: AuthEventKind, method?: AuthMethod) => stats.totals.filter((t) => t.kind === kind && (!method || t.method === method)).reduce((n, t) => n + t.count, 0);
  const inRange = (kind: AuthEventKind, method?: AuthMethod) => stats.days.filter((d) => d.kind === kind && (!method || d.method === method)).reduce((n, d) => n + d.count, 0);
  const days = dayList(stats.since, Number(range), stats.timeZone);
  const perDay = (kind: AuthEventKind) => days.map((day) => ({ day, count: stats.days.filter((d) => d.day === day && d.kind === kind).reduce((n, d) => n + d.count, 0) }));
  const today = days[days.length - 1];
  const todayCount = (kind: AuthEventKind) => stats.days.filter((d) => d.day === today && d.kind === kind).reduce((n, d) => n + d.count, 0);

  return (
    <div className="animate-fade-up mx-auto max-w-3xl">
      <PageHeader title="Sign-ups and sign-ins" sub={`Every new account and every sign-in, counted. Days in India time.`} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="Accounts made" value={total("signup")} sub={`${fmt(todayCount("signup"))} today`} />
        <Tile label="Sign-ins" value={total("signin")} sub={`${fmt(todayCount("signin"))} today`} />
        <Tile label="New visitors" value={total("guest")} sub="Guests, no account" />
        <Tile label={`Sign-ups, last ${range} days`} value={inRange("signup")} sub={`${fmt(inRange("signin"))} sign-ins`} />
      </div>

      <div className="mt-8 mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold tracking-[-0.02em]">By day</h2>
        <Segmented label="Time range" value={range} onChange={setRange} options={RANGES.map((r) => ({ value: r.value, label: r.label }))} />
      </div>
      <div className="space-y-4">
        <DayBars title="Accounts made" data={perDay("signup")} />
        <DayBars title="Sign-ins" data={perDay("signin")} />
      </div>

      <h2 className="mt-8 mb-3 text-xl font-bold tracking-[-0.02em]">By method</h2>
      <Card className="overflow-x-auto">
        <table className="w-full text-[15px]">
          <thead>
            <tr className="text-left text-[13px] text-muted">
              <th className="px-4 py-3 font-medium">Method</th>
              <th className="px-4 py-3 text-right font-medium">Sign-ups</th>
              <th className="px-4 py-3 text-right font-medium">Sign-ins</th>
              <th className="px-4 py-3 text-right font-medium">Sign-ups, {range} days</th>
              <th className="px-4 py-3 text-right font-medium">Sign-ins, {range} days</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line tabular-nums">
            {METHODS.map(({ method, label }) => (
              <tr key={method}>
                <td className="px-4 py-3 font-medium">{label}</td>
                <td className="px-4 py-3 text-right">{fmt(total("signup", method))}</td>
                <td className="px-4 py-3 text-right">{fmt(total("signin", method))}</td>
                <td className="px-4 py-3 text-right">{fmt(inRange("signup", method))}</td>
                <td className="px-4 py-3 text-right">{fmt(inRange("signin", method))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: number; sub: string }) {
  return (
    <Card className="px-4 py-4">
      <p className="text-[13px] text-muted">{label}</p>
      <p className="mt-1 text-[2rem] leading-none font-bold tracking-[-0.03em] tabular-nums">{fmt(value)}</p>
      <p className="mt-2 text-[13px] text-muted">{sub}</p>
    </Card>
  );
}

/** One series, one bar per day; hover or focus a day for its count. */
function DayBars({ title, data }: { title: string; data: { day: string; count: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.count));
  const shown = hover ?? data.length - 1;
  return (
    <Card className="px-4 pt-4 pb-3">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="text-[15px] font-semibold">{title}</h3>
        <p className="text-[13px] text-muted tabular-nums" aria-live="polite">
          {dayLabel(data[shown].day)}: <span className="font-semibold text-fg">{fmt(data[shown].count)}</span>
        </p>
      </div>
      <div className="flex h-28 items-end gap-[2px]" onMouseLeave={() => setHover(null)} role="img" aria-label={`${title} per day, most ${fmt(max)}`}>
        {data.map((d, i) => (
          <div
            key={d.day}
            className="flex h-full flex-1 cursor-default items-end"
            onMouseEnter={() => setHover(i)}
            title={`${dayLabel(d.day)}: ${fmt(d.count)}`}
          >
            <div
              className={`w-full rounded-t-[4px] ${hover === i ? "bg-accent" : "bg-accent/70"}`}
              style={{ height: d.count ? `${Math.max(4, (d.count / max) * 100)}%` : "1px", opacity: d.count ? 1 : 0.35 }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[12px] text-muted">
        <span>{dayLabel(data[0].day)}</span>
        <span>Today</span>
      </div>
    </Card>
  );
}

/** Every day (YYYY-MM-DD in the time zone) from `since`, `count` of them. */
function dayList(since: string, count: number, timeZone: string): string[] {
  const fmtDay = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const start = new Date(since).getTime() + 12 * 3_600_000; // midday, clear of the day's edges
  return Array.from({ length: count }, (_, i) => fmtDay.format(new Date(start + i * 86_400_000)));
}

const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
