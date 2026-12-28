"use client";

import { Baby, Cake, CalendarHeart, Flame, Flower2, Gem, Gift, HandHeart, Heart, Moon, PartyPopper, Plane, UserRound, Users } from "lucide-react";
import type { AppKey } from "@songmate/shared";
import { ChipLine } from "@/components/home/ChipLine";
import { useT } from "@/lib/i18n";

type Chip = { label: AppKey<"front">; idea: AppKey<"front">; Icon: typeof Cake };

const ROWS: Chip[][] = [
  [
    { label: "chipBirthday", idea: "ideaBirthday", Icon: Cake },
    { label: "chipFriend", idea: "ideaFriend", Icon: Users },
    { label: "chipMaa", idea: "ideaMaa", Icon: HandHeart },
    { label: "chipWedding", idea: "ideaWedding", Icon: Gem },
    { label: "chipBhajan", idea: "ideaBhajan", Icon: Flower2 },
    { label: "chipAnniversary", idea: "ideaAnniversary", Icon: CalendarHeart },
    { label: "chipRakhi", idea: "ideaRakhi", Icon: Gift },
  ],
  [
    { label: "chipLove", idea: "ideaLove", Icon: Heart },
    { label: "chipPapa", idea: "ideaPapa", Icon: UserRound },
    { label: "chipSufi", idea: "ideaSufi", Icon: Moon },
    { label: "chipParty", idea: "ideaParty", Icon: PartyPopper },
    { label: "chipLullaby", idea: "ideaLullaby", Icon: Baby },
    { label: "chipFarewell", idea: "ideaFarewell", Icon: Plane },
    { label: "chipCourage", idea: "ideaCourage", Icon: Flame },
  ],
];

/** Every idea in the one line, taking turns from the two lists so the kinds stay mixed. */
const CHIPS = ROWS[0].flatMap((chip, i) => [chip, ROWS[1][i]]);

/** A moving line of song ideas. Tapping one starts the sentence in the idea box. `dots`: a coloured dot in place of each chip's icon, inside a section with the home colours (rang.css). */
export function IdeaChips({ onPick, dots }: { onPick: (idea: string) => void; dots?: boolean }) {
  const t = useT("front");
  return (
    <ChipLine
      label={t("ideas")}
      items={CHIPS.map(({ label, idea, Icon }) => ({
        key: label,
        label: t(label),
        icon: dots ? undefined : <Icon className="size-3.5 shrink-0" aria-hidden />,
        onClick: () => onPick(t(idea)),
      }))}
    />
  );
}
