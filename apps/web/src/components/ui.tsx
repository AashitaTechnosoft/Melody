import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { AlertTriangle, Info } from "lucide-react";
import type { Part } from "@songmate/shared";
import { c, partColor, tint } from "@/lib/theme";
import { scoreColor } from "@/lib/songs";
import { Say } from "./site/PageWords";

export function cx(...cls: (string | false | null | undefined)[]) {
  return cls.filter(Boolean).join(" ");
}

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const variants: Record<Variant, string> = {
  primary: "bg-accent text-accent-ink hover:bg-accent/90",
  secondary: "bg-fg/[0.06] text-fg hover:bg-fg/[0.1]",
  ghost: "text-muted hover:text-fg hover:bg-fg/[0.05]",
  danger: "bg-danger/[0.08] text-danger hover:bg-danger/[0.14]",
};
const sizes: Record<Size, string> = {
  // Pill buttons, as on the landing page.
  sm: "h-9 px-4 text-sm gap-1.5 rounded-full",
  md: "h-11 px-5 text-[15px] gap-2 rounded-full",
  lg: "h-13 px-7 text-base gap-2.5 rounded-full",
};

export function buttonClass(variant: Variant = "primary", size: Size = "md", extra?: string) {
  return cx(
    "inline-flex select-none items-center justify-center font-semibold whitespace-nowrap transition-colors duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
    variants[variant],
    sizes[size],
    extra,
  );
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: Variant; size?: Size }) {
  return <button type="button" className={buttonClass(variant, size, className)} {...props} />;
}

export function LinkButton({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ComponentProps<typeof Link> & { variant?: Variant; size?: Size }) {
  return <Link className={buttonClass(variant, size, className)} {...props} />;
}

export function Card({ className, ...props }: ComponentProps<"div">) {
  return <div className={cx("rounded-[24px] bg-card", className)} {...props} />;
}

export function SectionTitle({ title, action, sub }: { title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <div>
        <h2 className="text-xl font-bold tracking-[-0.02em]">{title}</h2>
        {sub && <p className="mt-0.5 text-sm text-muted">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

export function PageHeader({ title, sub, action, eyebrow }: { title: string; sub?: string; action?: ReactNode; eyebrow?: string }) {
  return (
    <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow && <p className="mb-1.5 text-xs text-muted">{eyebrow}</p>}
        <h1 className="text-[2.25rem] leading-[1.08] font-bold tracking-[-0.04em] sm:text-5xl">{title}</h1>
        {sub && <p className="mt-2 max-w-xl text-muted">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

/** Toggleable filter chip. `color` (any CSS colour) marks the active state; it defaults to the accent. */
export function Chip({
  active,
  className,
  color,
  ...props
}: ComponentProps<"button"> & { active?: boolean; color?: string }) {
  const tone = color ?? c.accent;
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cx(
        "inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors duration-150 active:scale-[0.98]",
        active ? "font-semibold" : "bg-fg/[0.06] text-fg hover:bg-fg/[0.1]",
        className,
      )}
      style={active ? { color: tone, background: tint(tone, 12) } : undefined}
      {...props}
    />
  );
}

export function Badge({ children, color, className }: { children: ReactNode; color?: string; className?: string }) {
  const tone = color ?? c.muted;
  return (
    <span
      className={cx("inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-medium", className)}
      style={{ color: tone, background: tint(tone, 12) }}
    >
      {children}
    </span>
  );
}

export function PartDot({ part, className }: { part: Part; className?: string }) {
  return <span className={cx("inline-block size-2.5 rounded-full", className)} style={{ background: partColor[part] }} />;
}

// PartTag and ScoreRing show words, so they are client components (uiParts.tsx); this file stays usable on the server.
export { PartTag, ScoreRing } from "./uiParts";

export function StatBar({ label, value, color }: { label: string; value: number; color?: string }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between text-sm">
        <span className="text-muted">{label}</span>
        <span className="font-mono text-[13px] font-medium tabular-nums">{value}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-line">
        <div
          className="h-full rounded-full transition-[width] duration-700"
          style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: color ?? scoreColor(value) }}
        />
      </div>
    </div>
  );
}

export function Notice({ tone = "info", children, className }: { tone?: "info" | "warn" | "error"; children: ReactNode; className?: string }) {
  const color = tone === "info" ? c.info : tone === "warn" ? c.warning : c.danger;
  const Icon = tone === "info" ? Info : AlertTriangle;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cx("flex items-start gap-3 rounded-[14px] px-4 py-3 text-sm text-fg", className)}
      style={{ background: tint(color, 9) }}
    >
      <Icon className="mt-0.5 size-4 shrink-0" style={{ color }} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-xl bg-fg/[0.05]", className)} />;
}

export function PageSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <span className="sr-only">
        <Say area="commonUi" k="loading" />
      </span>
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-48 w-full" />
      <div className="grid gap-4 sm:grid-cols-3">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: ReactNode }) {
  return (
    <Card className="flex flex-col items-start px-6 py-10 sm:px-8">
      <div className="mb-4 text-faint">{icon}</div>
      <h3 className="font-display text-lg font-semibold tracking-tight">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </Card>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      disabled={disabled}
      className="inline-flex min-h-11 items-center gap-2.5 text-sm text-muted transition-colors duration-150 hover:text-fg disabled:pointer-events-none disabled:opacity-40"
    >
      <span className={cx("relative h-5 w-9 rounded-full transition-colors duration-150", checked ? "bg-accent" : "bg-line-strong")}>
        <span className={cx("absolute top-0.5 size-4 rounded-full bg-card shadow-card transition-all duration-150", checked ? "left-[18px]" : "left-0.5")} />
      </span>
      {label}
    </button>
  );
}

/** Two or three choices in one grey track; the chosen one sits on a white thumb. */
export function Segmented<T extends string | number | boolean>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string; caption?: string; icon?: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-1 rounded-[14px] bg-card p-1">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx(
            "flex min-h-11 flex-1 flex-col items-center justify-center rounded-[11px] px-2 py-1.5 text-sm transition-colors duration-150",
            o.value === value ? "bg-bg font-semibold text-fg shadow-card dark:bg-card-hover" : "text-muted hover:text-fg",
          )}
        >
          <span className="inline-flex items-center gap-1.5">
            {o.icon}
            {o.label}
          </span>
          {o.caption && <span className="text-xs font-normal text-muted">{o.caption}</span>}
        </button>
      ))}
    </div>
  );
}

/** A form row: label, optional hint on the right, then the control. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <h3 className="text-[15px] font-semibold">{label}</h3>
        {hint && <span className="text-right text-[13px] text-muted">{hint}</span>}
      </div>
      {children}
    </div>
  );
}
