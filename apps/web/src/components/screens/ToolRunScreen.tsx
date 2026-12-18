"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Download, Loader2, PencilLine, SearchX, Trash2 } from "lucide-react";
import { MASTER_LOUDNESS, type MasterInfo, type ToolOutput, type ToolRun } from "@songmate/shared";
import { api, isApiError, type AudioFormat } from "@/lib/api";
import { deleteRun, isActiveRun, resultName, runHref, saveFile, toolHref, useToolRun } from "@/lib/tools";
import { ErrorState, InlineError } from "@/components/ApiState";
import { AudioPlayer } from "@/components/tools/AudioPlayer";
import { isWholeSong, TOOL_LIST, toolName } from "@/components/tools/toolInfo";
import { EqBars } from "@/components/brand";
import { Button, Card, EmptyState, LinkButton, Notice, PageSkeleton, SectionTitle } from "@/components/ui";
import { useT } from "@/lib/i18n";

const FORMATS: AudioFormat[] = ["mp3", "wav", "flac"];

export function ToolRunScreen({ id }: { id: string }) {
  const t = useT("toolsScreen");
  const { data: run, error, refetchError, reload } = useToolRun(id);
  if (isApiError(error, "not_found"))
    return <EmptyState icon={<SearchX className="size-6" />} title={t("resultNotFound")} body={t("resultNotFoundBody")} action={<LinkButton href="/app/tools">{t("allTools")}</LinkButton>} />;
  if (error) return <ErrorState error={error} onRetry={reload} title={t("resultLoadFailed")} />;
  if (!run) return <PageSkeleton />;
  return (
    <div className="animate-fade-up mx-auto max-w-2xl">
      <Link href="/app/tools" className="-mt-2 mb-4 inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" aria-hidden /> {t("back")}
      </Link>
      <header className="mb-8">
        <h1 className="text-[2.125rem] leading-[1.12] font-bold tracking-[-0.03em] break-words">{run.source.name ?? t("myRecording")}</h1>
        <p className="mt-2 text-lg font-medium text-accent">{toolName(run.tool)}</p>
      </header>
      {isActiveRun(run) ? <Progress run={run} stuck={refetchError} /> : run.status === "failed" ? <Failed run={run} /> : <Results run={run} />}
      <Remove run={run} />
    </div>
  );
}

function Progress({ run, stuck }: { run: ToolRun; stuck: unknown }) {
  const t = useT("toolsScreen");
  return (
    <Card className="space-y-4 p-5">
      <p role="status" className="flex items-center gap-2.5 font-medium">
        <EqBars className="text-accent" /> {run.step}
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-label={run.step} aria-valuemin={0} aria-valuemax={100} aria-valuenow={run.progress}>
        <div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${run.progress}%` }} />
      </div>
      <p className="text-sm text-muted">{t("leaveNote")}</p>
      {stuck != null && <InlineError error={stuck} />}
    </Card>
  );
}

function Failed({ run }: { run: ToolRun }) {
  const t = useT("toolsScreen");
  return (
    <div className="space-y-4">
      <Notice tone="error">{run.error ?? t("failedDefault")}</Notice>
      <LinkButton href={toolHref(run.tool, run.source)} variant="secondary">
        {t("tryAgain")}
      </LinkButton>
    </div>
  );
}

function Results({ run }: { run: ToolRun }) {
  const t = useT("toolsScreen");
  return (
    <div className="space-y-6">
      {run.songId && (
        <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
          <p className="font-medium">{t("inYourSongs")}</p>
          <LinkButton href={`/app/songs/${run.songId}`}>{t("openSong")}</LinkButton>
        </Card>
      )}
      {run.tool === "master" && <MasterFacts info={run.info as unknown as MasterInfo | undefined} />}
      {run.outputs.map((o) => (o.kind === "midi" ? <MidiResult key={o.id} run={run} out={o} /> : <AudioResult key={o.id} run={run} out={o} />))}
    </div>
  );
}

const lufs = (n: number) => `${n.toFixed(1).replace("-", "−")} LUFS`;

function MasterFacts({ info }: { info?: MasterInfo }) {
  const t = useT("toolsScreen");
  if (!info) return null;
  const rows: [string, string, string][] = [
    [t("loudness"), lufs(info.before.lufs), lufs(info.after.lufs)],
    [t("highestPeak"), `${info.before.peakDb.toFixed(1).replace("-", "−")} dB`, `${info.after.peakDb.toFixed(1).replace("-", "−")} dB`],
  ];
  return (
    <div>
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="text-left text-muted">
            <th className="py-1.5 font-normal">
              <span className="sr-only">{t("measure")}</span>
            </th>
            <th className="py-1.5 font-normal">{t("before")}</th>
            <th className="py-1.5 font-normal">{t("after")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, before, after]) => (
            <tr key={name} className="border-t border-line">
              <th className="py-2.5 text-left font-medium">{name}</th>
              <td className="py-2.5 text-muted">{before}</td>
              <td className="py-2.5 font-semibold">{after}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[13px] text-muted">{t("streamingLoudness", { lufs: lufs(MASTER_LOUDNESS.streaming) })}</p>
    </div>
  );
}

/** Download buttons that show which one is busy. */
function useDownload(run: ToolRun, out: ToolOutput) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const download = async (ending: string, format?: AudioFormat) => {
    setBusy(ending);
    setError(null);
    try {
      saveFile(await api.downloadToolOutput(run.id, out.id, format), `${run.source.name ?? "Melody"} - ${out.label}.${ending}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, download };
}

function AudioResult({ run, out }: { run: ToolRun; out: ToolOutput }) {
  const t = useT("toolsScreen");
  const { busy, error, download } = useDownload(run, out);
  const source = { kind: "run", runId: run.id, output: out.id } as const;
  const next = TOOL_LIST.filter((x) => (x.id === "song" ? isWholeSong(run, out.id) : x.id !== run.tool));
  return (
    <section>
      <SectionTitle title={out.label} />
      <Card className="space-y-4 p-4">
        <AudioPlayer src={out.url} label={resultName(run, out.label)} />
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("downloadOf", { name: out.label })}>
          {FORMATS.map((f) => (
            <Button key={f} variant="secondary" size="sm" className="!h-11" disabled={busy !== null} onClick={() => void download(f, f)}>
              {busy === f ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />} {f.toUpperCase()}
            </Button>
          ))}
        </div>
        {error != null && <InlineError error={error} />}
      </Card>
      <details className="mt-2">
        <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-lg text-sm font-medium text-accent">{t("useInAnother")}</summary>
        <div className="flex flex-wrap gap-2 pt-1 pb-2">
          {next.map((x) => (
            <LinkButton key={x.id} href={toolHref(x.id, source)} variant="secondary" size="sm" className="!h-11">
              <x.icon className="size-4" aria-hidden /> {x.name}
            </LinkButton>
          ))}
        </div>
      </details>
    </section>
  );
}

function MidiResult({ run, out }: { run: ToolRun; out: ToolOutput }) {
  const t = useT("toolsScreen");
  const { busy, error, download } = useDownload(run, out);
  const count = typeof run.info?.notes === "number" ? run.info.notes : null;
  const noteCount = count === null ? null : count === 1 ? t("notesOne") : t("notesMany", { count });
  const edited = run.info?.edited === true;
  return (
    <section>
      <SectionTitle title={out.label} sub={noteCount !== null ? (edited ? t("notesEdited", { notes: noteCount }) : noteCount) : edited ? t("edited") : undefined} />
      <Card className="space-y-4 p-4">
        <div className="flex flex-wrap gap-2">
          <LinkButton href={`${runHref(run.id)}/notes?output=${encodeURIComponent(out.id)}`}>
            <PencilLine className="size-4" aria-hidden /> {t("listenEdit")}
          </LinkButton>
          <Button variant="secondary" disabled={busy !== null} onClick={() => void download("mid")}>
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />} {t("midiFile")}
          </Button>
        </div>
        {error != null && <InlineError error={error} />}
      </Card>
    </section>
  );
}

function Remove({ run }: { run: ToolRun }) {
  const t = useT("toolsScreen");
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const active = isActiveRun(run);
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteRun(run.id);
      router.push("/app/tools");
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <div className="mt-12">
      {asking ? (
        <Card className="space-y-4 p-5">
          <p>{active ? t("askStop") : run.songId ? t("askDeleteEntry") : t("askDeleteResult")}</p>
          {error != null && <InlineError error={error} />}
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => setAsking(false)}>
              {t("cancel")}
            </Button>
            <Button variant="danger" className="flex-1" disabled={busy} onClick={() => void remove()}>
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Trash2 className="size-4" aria-hidden />} {active ? t("stop") : t("delete")}
            </Button>
          </div>
        </Card>
      ) : (
        <Button variant="ghost" className="-ml-3 !px-3 !text-danger" onClick={() => setAsking(true)}>
          <Trash2 className="size-4" aria-hidden /> {active ? t("stop") : t("deleteResult")}
        </Button>
      )}
    </div>
  );
}
