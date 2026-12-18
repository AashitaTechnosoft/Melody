"use client";

import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Check, FileAudio, Loader2, Upload } from "lucide-react";
import { formatMs } from "@songmate/shared";
import { api } from "@/lib/api";
import { useMe } from "@/lib/data";
import { AUDIO_ENDINGS, asAudio, fromUpload, type PickedSource, type SourceChoices } from "@/lib/tools";
import { songSubtitle } from "@/lib/songs";
import { InlineError } from "@/components/ApiState";
import { SongArt } from "@/components/songs/SongArt";
import { Button, Segmented, Skeleton, cx } from "@/components/ui";
import { AudioPlayer } from "./AudioPlayer";
import { useT } from "@/lib/i18n";

type Tab = "songs" | "results" | "upload";

/** Choose what to work on: a finished song, an earlier result, or a recording. */
export function SourcePicker({
  choices,
  value,
  onChange,
  label,
  here,
}: {
  choices: SourceChoices;
  value: PickedSource | null;
  onChange: (s: PickedSource | null) => void;
  label?: string;
  /** This page's address, to come back to after signing in. */
  here: string;
}) {
  const t = useT("toolForms");
  const [tab, setTab] = useState<Tab>("songs");

  if (value)
    return (
      <div className="space-y-3 rounded-[18px] bg-card p-4">
        <div className="flex items-center gap-4">
          {value.song ? <SongArt song={value.song} className="!size-14" /> : <FileTile />}
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{value.name}</span>
            <span className="block text-sm text-muted tabular-nums">{formatMs(value.durationMs)}</span>
          </span>
          <Button variant="secondary" size="sm" className="!h-11" onClick={() => onChange(null)}>
            {t("change")}
          </Button>
        </div>
        {value.url && <AudioPlayer src={value.url} label={value.name} />}
      </div>
    );

  return (
    <div>
      <Segmented
        label={label ?? t("whatToWorkOn")}
        value={tab}
        onChange={setTab}
        options={[
          { value: "songs", label: t("songs") },
          { value: "results", label: t("earlierResults") },
          { value: "upload", label: t("myRecording") },
        ]}
      />
      <div className="mt-3">
        {tab === "upload" ? (
          <UploadBox onDone={onChange} here={here} />
        ) : choices.error != null ? (
          <InlineError error={choices.error} onRetry={choices.reload} />
        ) : choices.loading ? (
          <Skeleton className="h-48 rounded-[18px]" />
        ) : (
          <Options
            items={tab === "songs" ? choices.songs : choices.results}
            empty={tab === "songs" ? t("noSongs") : t("noResults")}
            onPick={onChange}
          />
        )}
      </div>
    </div>
  );
}

const FileTile = () => (
  <span className="grid size-14 shrink-0 place-items-center rounded-[10px] bg-fg/[0.06] text-muted" aria-hidden>
    <FileAudio className="size-6" />
  </span>
);

function Options({ items, empty, onPick }: { items: PickedSource[]; empty: string; onPick: (s: PickedSource) => void }) {
  if (!items.length) return <p className="rounded-[18px] bg-card px-5 py-8 text-sm text-muted">{empty}</p>;
  return (
    <ul className="max-h-96 divide-y divide-line overflow-y-auto rounded-[18px] bg-card">
      {items.map((s) => (
        <li key={JSON.stringify(s.source)}>
          <button
            type="button"
            onClick={() => onPick(s)}
            className="flex min-h-[72px] w-full items-center gap-4 px-4 py-3 text-left transition-colors duration-150 hover:bg-card-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
          >
            {s.song ? <SongArt song={s.song} className="!size-12" /> : <FileTile />}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{s.name}</span>
              <span className="block truncate text-sm text-muted tabular-nums">
                {[s.source.kind === "song" && s.song && songSubtitle(s.song), formatMs(s.durationMs)].filter(Boolean).join(" · ")}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function UploadBox({ onDone, here }: { onDone: (s: PickedSource) => void; here: string }) {
  const t = useT("toolForms");
  const me = useMe();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (me.data?.user.isGuest)
    return (
      <p className="rounded-[18px] bg-card px-5 py-8 text-sm text-muted">
        {t.rich("signInFirst", {
          link: (
            <Link href={`/signin?next=${encodeURIComponent(here)}`} className="font-semibold text-accent hover:underline">
              {t("signIn")}
            </Link>
          ),
        })}
      </p>
    );

  const take = async (file: File | undefined) => {
    if (!file || busy) return;
    const audio = asAudio(file);
    if (!audio) return setError(new Error(t("chooseSoundFile")));
    setBusy(true);
    setError(null);
    try {
      onDone(fromUpload(await api.uploadToolAudio(audio, file.name.replace(/\.[^.]+$/, ""))));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void take(e.dataTransfer.files[0]);
      }}
      className={cx("rounded-[18px] px-5 py-8 transition-colors duration-150", over ? "bg-accent/[0.12]" : "bg-card")}
    >
      <p className="mb-4 text-sm text-muted">{t("uploadRules")}</p>
      <Button variant="secondary" disabled={busy || me.loading} onClick={() => input.current?.click()}>
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />} {busy ? t("uploading") : t("chooseFile")}
      </Button>
      <input
        ref={input}
        type="file"
        accept={`audio/*,${AUDIO_ENDINGS}`}
        className="sr-only"
        tabIndex={-1}
        aria-label={t("soundFile")}
        onChange={(e) => {
          void take(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {error != null && <InlineError error={error} className="mt-4" />}
    </div>
  );
}

/** One of a few choices, as a row with a tick. */
export function ChoiceRow({ on, title, sub, onClick, side, disabled }: { on: boolean; title: string; sub?: string; onClick: () => void; side?: ReactNode; disabled?: boolean }) {
  return (
    <div className={cx("flex min-h-14 items-center rounded-2xl transition-colors duration-150", on ? "bg-accent/[0.12]" : "bg-card", !on && !disabled && "hover:bg-card-hover")}>
      <button type="button" aria-pressed={on} disabled={disabled} onClick={onClick} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-2xl px-4 py-2.5 text-left disabled:opacity-50">
        <span className={cx("grid size-5 shrink-0 place-items-center rounded-full", on ? "bg-accent text-accent-ink" : "border border-line-strong")} aria-hidden>
          {on && <Check className="size-3.5" strokeWidth={3} />}
        </span>
        <span className="min-w-0">
          <span className="block text-[15px] font-semibold">{title}</span>
          {sub && <span className="block text-[13px] text-muted">{sub}</span>}
        </span>
      </button>
      {side}
    </div>
  );
}

