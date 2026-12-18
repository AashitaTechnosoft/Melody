"use client";

import { useLayoutEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2, SearchX } from "lucide-react";
import type { ToolSource } from "@songmate/shared";
import { runHref, sameSource, startTool, toolHref, useSources, useToolsInfo, type PickedSource } from "@/lib/tools";
import { InlineError } from "@/components/ApiState";
import { ActionBar } from "@/components/create/parts";
import { SourcePicker } from "@/components/tools/SourcePicker";
import { TOOL_FORMS } from "@/components/tools/ToolForms";
import { toolText, type ToolText } from "@/components/tools/toolInfo";
import { Button, EmptyState, Field, LinkButton, Notice, PageHeader } from "@/components/ui";
import { useT } from "@/lib/i18n";

export function ToolScreen({ tool, source }: { tool: string; source?: ToolSource }) {
  const t = useT("toolsScreen");
  const text = toolText(tool);
  if (!text) return <EmptyState icon={<SearchX className="size-6" />} title={t("toolNotFound")} body={t("toolNotFoundBody")} action={<LinkButton href="/app/tools">{t("allTools")}</LinkButton>} />;
  return <ToolForm key={text.id} text={text} wanted={source} />;
}

function ToolForm({ text, wanted }: { text: ToolText; wanted?: ToolSource }) {
  const t = useT("toolsScreen");
  const router = useRouter();
  const choices = useSources();
  const infoQ = useToolsInfo();
  // undefined: not chosen here yet, so the one from the address counts.
  const [chosen, setChosen] = useState<PickedSource | null | undefined>(undefined);
  const [params, setParams] = useState<Record<string, unknown> | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  // The page is kept when it is left; coming back, the button has to work again.
  useLayoutEffect(() => () => setStarting(false), []);

  const all = [...choices.songs, ...choices.results];
  const asked = wanted && all.find((s) => sameSource(s.source, wanted));
  const picked = chosen === undefined ? (asked ?? null) : chosen;
  const missing = chosen === undefined && wanted && !asked && !choices.loading && choices.error == null;
  const status = infoQ.data?.tools.find((x) => x.id === text.id);
  const off = status && !status.available ? status.reason : null;
  const Form = TOOL_FORMS[text.id];
  const here = toolHref(text.id, picked?.source ?? wanted);

  const start = async () => {
    if (!picked || !params) return;
    setStarting(true);
    setError(null);
    try {
      const run = await startTool(text.id, picked.source, params);
      router.push(runHref(run.id));
    } catch (err) {
      setError(err);
      setStarting(false);
    }
  };

  return (
    <div className="animate-fade-up mx-auto max-w-2xl">
      <Link href="/app/tools" className="-mt-2 mb-4 inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" aria-hidden /> {t("back")}
      </Link>
      <PageHeader title={text.name} sub={text.long} />
      <div className="space-y-8">
        {off && <Notice tone="warn">{off}</Notice>}
        {missing && <Notice tone="warn">{t("sourceGone")}</Notice>}
        <Field label={t("whatToWorkOn")}>
          <SourcePicker
            choices={choices}
            value={picked}
            here={here}
            onChange={(s) => {
              setChosen(s);
              setParams(null);
              setError(null);
            }}
          />
        </Field>
        {picked && <Form key={JSON.stringify(picked.source)} picked={picked} choices={choices} info={infoQ.data} here={here} onParams={setParams} />}
      </div>
      <ActionBar>
        {error != null && <InlineError error={error} />}
        <Button size="lg" className="w-full" disabled={!picked || !params || starting || !!off} onClick={() => void start()}>
          {starting && <Loader2 className="size-5 animate-spin" aria-hidden />} {text.action}
        </Button>
      </ActionBar>
    </div>
  );
}
