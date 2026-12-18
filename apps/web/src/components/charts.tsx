"use client";

import { useState } from "react";
import type { ProgressPoint } from "@songmate/shared";
import { formatDate } from "@/lib/songs";
import { c, tint } from "@/lib/theme";
import { useT } from "@/lib/i18n";

const fmtDay = (d: string) => formatDate(`${d}T12:00:00Z`);

/** Single-series line chart with hover crosshair + tooltip. The card title names the series. */
export function LineChart({
  data,
  value,
  unit = "",
  height = 200,
  color = c.accent2,
  domain,
  label,
}: {
  data: ProgressPoint[];
  value: (p: ProgressPoint) => number;
  unit?: string;
  height?: number;
  color?: string;
  domain?: [number, number];
  label: string;
}) {
  const tx = useT("practiceLib");
  const [hover, setHover] = useState<number | null>(null);
  const W = 600;
  const H = height;
  const pad = { l: 34, r: 12, t: 14, b: 26 };
  const vals = data.map(value);
  const lo = domain?.[0] ?? Math.floor((Math.min(...vals) - 5) / 10) * 10;
  const hi = domain?.[1] ?? Math.ceil((Math.max(...vals) + 5) / 10) * 10;
  const x = (i: number) => pad.l + (i / Math.max(1, data.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo || 1)) * (H - pad.t - pad.b);
  const line = vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(vals.length - 1)} ${H - pad.b} L${x(0)} ${H - pad.b} Z`;
  const ticks = [lo, (lo + hi) / 2, hi];

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full touch-none"
        role="img"
        aria-label={tx("chartLabel", { label, from: `${vals.at(0)}${unit}`, to: `${vals.at(-1)}${unit}`, count: data.length })}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - rect.left) / rect.width) * W;
          const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (data.length - 1));
          setHover(Math.max(0, Math.min(data.length - 1, i)));
        }}
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="stroke-line" strokeDasharray="3 5" />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" fontSize={11} className="fill-faint font-mono">
              {Math.round(t)}
            </text>
          </g>
        ))}
        {[0, Math.floor((data.length - 1) / 2), data.length - 1].map((i) => (
          <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"} fontSize={11} className="fill-faint">
            {fmtDay(data[i].date)}
          </text>
        ))}
        <path d={area} style={{ fill: tint(color, 7) }} />
        <path d={line} fill="none" style={{ stroke: color }} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} className="stroke-muted" strokeOpacity={0.4} />
            <circle cx={x(hover)} cy={y(vals[hover])} r={5} className="stroke-card" style={{ fill: color }} strokeWidth={2} />
          </g>
        )}
        {hover == null && <circle cx={x(vals.length - 1)} cy={y(vals.at(-1) ?? 0)} r={4.5} className="stroke-card" style={{ fill: color }} strokeWidth={2} />}
      </svg>
      {hover != null && (
        <div
          className="pointer-events-none absolute top-0 rounded-md border border-line bg-card px-3 py-2 text-xs shadow-card"
          style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover > data.length / 2 ? "-105%" : "5%"})` }}
        >
          <div className="text-muted">{fmtDay(data[hover].date)}</div>
          <div className="font-mono font-medium text-fg tabular-nums">
            {tx("chartTip", { value: `${vals[hover]}${unit}`, label: label.toLowerCase() })}
          </div>
        </div>
      )}
    </div>
  );
}

/** Single-series bar chart (practice minutes per day) with per-bar hover. */
export function BarChart({ data, height = 120, color = c.accent2 }: { data: ProgressPoint[]; height?: number; color?: string }) {
  const tx = useT("practiceLib");
  const [hover, setHover] = useState<number | null>(null);
  const W = 600;
  const H = height;
  const padB = 22;
  const max = Math.max(10, ...data.map((d) => d.minutes));
  const slot = W / data.length;
  const bw = Math.min(26, slot - 6);
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={tx("minutesChart", { count: data.reduce((a, d) => a + d.minutes, 0) })}>
        <line x1={0} x2={W} y1={H - padB} y2={H - padB} className="stroke-line" />
        {data.map((d, i) => {
          const h = (d.minutes / max) * (H - padB - 8);
          const bx = i * slot + (slot - bw) / 2;
          const by = H - padB - h;
          return (
            <g key={d.date} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
              <rect x={i * slot} y={0} width={slot} height={H} fill="transparent" />
              {d.minutes > 0 ? (
                <path
                  d={`M${bx} ${H - padB} V${by + 4} Q${bx} ${by} ${bx + 4} ${by} H${bx + bw - 4} Q${bx + bw} ${by} ${bx + bw} ${by + 4} V${H - padB} Z`}
                  style={{ fill: color }}
                  opacity={hover == null || hover === i ? 1 : 0.45}
                />
              ) : (
                <rect x={bx} y={H - padB - 2} width={bw} height={2} rx={1} className="fill-line" />
              )}
              {(i === 0 || i === data.length - 1) && (
                <text x={bx + bw / 2} y={H - 6} textAnchor="middle" fontSize={11} className="fill-faint">
                  {fmtDay(d.date)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hover != null && (
        <div
          className="pointer-events-none absolute -top-2 rounded-md border border-line bg-card px-3 py-2 text-xs shadow-card"
          style={{ left: `${((hover + 0.5) / data.length) * 100}%`, transform: "translate(-50%, -100%)" }}
        >
          <div className="text-muted">{fmtDay(data[hover].date)}</div>
          <div className="font-medium text-fg">
            {tx.rich("minutesTip", { count: <span className="font-mono tabular-nums">{data[hover].minutes}</span> })}
          </div>
        </div>
      )}
    </div>
  );
}
