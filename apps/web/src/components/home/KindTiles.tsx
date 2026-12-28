"use client";

import type { ReactNode } from "react";

export type HomeKind = "music" | "shayari" | "forSomeone";

/** "Music | Shayari | For someone" as three cards, the chosen one filled with its colour (styles: rang.css). */
export function KindTiles({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: HomeKind;
  options: { value: HomeKind; label: string; caption: string; icon: ReactNode }[];
  onChange: (v: HomeKind) => void;
}) {
  return (
    <div className="rang-tiles">
      <div role="group" aria-label={label} className="rang-grid">
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)} className="rang-tile" data-kind={o.value}>
            <span aria-hidden className="rang-badge">
              {o.icon}
            </span>
            <span className="min-w-0">
              <span className="rang-name" dir="auto">
                {o.label}
              </span>
              <span className="rang-caption" dir="auto">
                {o.caption}
              </span>
            </span>
            <span aria-hidden className="rang-eq">
              <i />
              <i />
              <i />
              <i />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
