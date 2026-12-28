"use client";

import type { ReactNode, Ref } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, Feather, Gift, MicVocal, Music } from "lucide-react";
import { Card, Chip, LinkButton, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { KindStaff, type CreateKind } from "./KindStaff";

/** Step dots: the steps done and the current one are filled. */
function StepDots({ step }: { step: 1 | 2 | 3 }) {
  const t = useT("createParts");
  return (
    <p className="flex items-center gap-1.5" aria-label={t("stepOf", { step })}>
      {[1, 2, 3].map((n) => (
        <span key={n} aria-hidden className={cx("h-1.5 rounded-full transition-all duration-200", n === step ? "w-6 bg-accent" : n < step ? "w-1.5 bg-accent" : "w-1.5 bg-line-strong")} />
      ))}
    </p>
  );
}

/** Title block of a Create step: back (or step dots), a big title and at most one short muted line. `compact` makes the title a single plain line instead. */
export function StepHeader({
  step,
  title,
  sub,
  onBack,
  badge,
  titleRef,
  compact,
}: {
  step: 1 | 2 | 3;
  title: string;
  sub?: ReactNode;
  onBack?: () => void;
  badge?: ReactNode;
  titleRef?: Ref<HTMLHeadingElement>;
  compact?: boolean;
}) {
  const t = useT("createParts");
  return (
    <header className={compact ? "mb-4" : "mb-7"}>
      <div className="mb-2 flex min-h-11 items-center justify-between gap-3">
        {onBack ? (
          <button type="button" onClick={onBack} className="-ml-2 inline-flex h-11 items-center gap-0.5 rounded-full pr-4 pl-1.5 text-[15px] font-medium text-accent hover:bg-fg/[0.05]">
            <ChevronLeft className="size-5" /> {t("back")}
          </button>
        ) : (
          <StepDots step={step} />
        )}
        {onBack ? <StepDots step={step} /> : badge}
      </div>
      <h1
        ref={titleRef}
        tabIndex={-1}
        className={cx("outline-none", compact ? "text-[17px] leading-snug font-semibold" : "text-[2.25rem] leading-[1.08] font-bold tracking-[-0.04em] sm:text-5xl")}
      >
        {title}
      </h1>
      {sub && <p className="mt-2 text-muted">{sub}</p>}
    </header>
  );
}

/** Single-choice chips: one row that scrolls sideways on a phone, wrapped on wider screens. */
export function ChipRow<T extends string>({
  label,
  values,
  value,
  text,
  onChange,
}: {
  label: string;
  values: readonly T[];
  value: T;
  text: (v: T) => string;
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="scrollbar-none -mx-4 -my-1 flex gap-2 overflow-x-auto px-4 py-1 sm:mx-0 sm:flex-wrap sm:px-0">
      {values.map((v) => (
        <Chip key={v} active={v === value} onClick={() => onChange(v)} className="min-h-11 shrink-0">
          {text(v)}
        </Chip>
      ))}
    </div>
  );
}

/** The step's one main button, kept in reach: above the tab bar on phones, at the bottom of the window on desktop. */
export function ActionBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 -mx-4 mt-6 space-y-3 bg-bg px-4 py-3 sm:mx-0 sm:px-0 lg:bottom-0 lg:py-5">
      {children}
    </div>
  );
}

/** "In my voice". Without a voice recording it only offers the voice test. */
export function OwnVoiceTile({ value, available, loading, onChange }: { value: boolean; available: boolean; loading: boolean; onChange: (v: boolean) => void }) {
  const t = useT("createParts");
  const text = <span className="min-w-0 flex-1 text-[15px] font-semibold">{t("inMyVoice")}</span>;
  if (!available)
    return (
      <Card className="flex flex-wrap items-center gap-3 p-4">
        <span className="flex min-w-40 flex-1 items-center gap-3.5">
          <MicVocal className="size-5 shrink-0 text-faint" />
          {text}
        </span>
        {!loading && (
          <LinkButton href="/app/voice-test" variant="secondary" className="shrink-0">
            {t("takeVoiceTest")}
          </LinkButton>
        )}
      </Card>
    );
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
      className="flex min-h-15 w-full items-center gap-3.5 rounded-[24px] bg-card p-4 text-left transition-colors duration-150 hover:bg-card-hover"
    >
      <MicVocal className="size-5 shrink-0 text-accent" />
      {text}
      <span className={cx("relative h-7 w-12 shrink-0 rounded-full transition-colors duration-150", value ? "bg-accent" : "bg-line-strong")}>
        <span className={cx("absolute top-0.5 left-0.5 size-6 rounded-full bg-accent-ink transition-transform duration-150", value && "translate-x-5")} />
      </span>
    </button>
  );
}

/** "Music | Shayari | For someone" at the top of Create: each is its own page. */
export function CreateKindSwitch({ value }: { value: CreateKind }) {
  const router = useRouter();
  const t = useT("createParts");
  return (
    // The staff keeps room above its lines for the stems, so it starts a little higher than the page does.
    // "For someone" has its big title straight under it, with no step dots between: it gets more space.
    // Below 2xl it rises less: Tools and the avatar in the top right corner would lie on its last tab.
    <div className={cx("max-sm:-mt-2 lg:-mt-2 2xl:-mt-8", value === "forSomeone" ? "mb-4" : "mb-2 max-sm:mb-0")}>
      <KindStaff
        label={t("whatToCreate")}
        value={value}
        onChange={(v) => v !== value && router.push(v === "music" ? "/app/create" : v === "shayari" ? "/app/create/shayari" : "/app/create/for-someone")}
        options={[
          { value: "music", label: t("kindMusic"), caption: t("kindMusicCaption"), icon: <Music className="size-4" aria-hidden /> },
          { value: "shayari", label: t("kindShayari"), caption: t("kindShayariCaption"), icon: <Feather className="size-4" aria-hidden /> },
          { value: "forSomeone", label: t("kindForSomeone"), caption: t("kindForSomeoneCaption"), icon: <Gift className="size-4" aria-hidden /> },
        ]}
      />
    </div>
  );
}
