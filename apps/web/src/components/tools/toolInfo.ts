import { ListMusic, Mic, Music2, Replace, Save, Scissors, Shuffle, Sparkles, StretchHorizontal, type LucideIcon } from "lucide-react";
import type { ToolId, ToolRun } from "@songmate/shared";
import { tr } from "@/lib/words";

export interface ToolText {
  id: ToolId;
  name: string;
  /** One line for the list of tools. */
  short: string;
  /** Under the title of the tool's page. */
  long: string;
  /** The start button. */
  action: string;
  icon: LucideIcon;
}

/** The words are looked up when read, so they follow the language on screen (area "toolInfo", keys `<id>Name` ...). */
const tool = (id: ToolId, icon: LucideIcon): ToolText => ({
  id,
  icon,
  get name() {
    return tr("toolInfo", `${id}Name`);
  },
  get short() {
    return tr("toolInfo", `${id}Short`);
  },
  get long() {
    return tr("toolInfo", `${id}Long`);
  },
  get action() {
    return tr("toolInfo", `${id}Action`);
  },
});

const TEXTS: ToolText[] = [
  tool("singer", Mic),
  tool("stems", Scissors),
  tool("extend", StretchHorizontal),
  tool("remix", Shuffle),
  tool("replace", Replace),
  tool("master", Sparkles),
  tool("midi", Music2),
  tool("song", Save),
];

const BY_ID = new Map(TEXTS.map((t) => [t.id, t]));

/** The tools on the Tools page; "Save as a song" is offered on results and recordings. */
export const TOOL_LIST = TEXTS;
export const toolText = (id: string): ToolText | undefined => BY_ID.get(id as ToolId);
export const toolName = (id: ToolId) => BY_ID.get(id)?.name ?? tr("toolInfo", "tool");
export const ToolFallbackIcon = ListMusic;

/** Whether a result is a whole song: not a separate part of one. */
export const isWholeSong = (run: Pick<ToolRun, "tool">, output: string) => ["master", "extend", "remix", "replace"].includes(run.tool) || (run.tool === "singer" && output === "full");
