#!/usr/bin/env python3
"""
Markdown tables from style_eval.py output.

  python3 table.py generated.jsonl [--real real.jsonl]

Generated rows are grouped per song, in variant order; real songs are summarised per family
(median tempo / energy, and how often CLAP's top label is the family). Stdlib only.
"""
from __future__ import annotations

import argparse
import json
import statistics as st
from collections import defaultdict

ORDER = ["a_romantic", "a_energetic", "a_s2", "b_bpm", "c_caption", "c_caption_s2", "d_think", "d_think_cot", "e_steps16", "e_sde"]
SONGS = ["punjabi-rock", "hindi-ballad", "bhangra", "bollywood-dance"]


def rows(path: str) -> list[dict]:
    with open(path) as fh:
        return [json.loads(l) for l in fh if l.strip()]


def fmt(v, nd=0):
    if v is None:
        return "-"
    return f"{v:.{nd}f}" if isinstance(v, float) else str(v)


def generated(rs: list[dict]) -> str:
    out = [
        "| song | variant | bpm asked | measured (beat track) | folded / err | tempogram peaks (asked seen) | RMS dB | centroid Hz | onsets/s | perc. share | vocal share | CLAP energy | CLAP top (p) | expected p / margin |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    by = {(r.get("song"), r.get("variant")): r for r in rs if "error" not in r}
    for s in SONGS:
        for v in ORDER:
            r = by.get((s, v))
            if not r:
                continue
            fold = {"x1": "", "half": " (half)", "double": " (double)"}[r["bpm_fold"]]
            peaks = ", ".join(f"{p:.0f}" for p in r["tempo_peaks"])
            seen = "yes" if r.get("asked_in_peaks") else "no"
            out.append(
                f"| {s} | {v} | {fmt(r.get('bpm_asked'))} | {r['bpm']:.0f} | {r['bpm_folded']:.0f}{fold} / {r['bpm_err_pct']:+.0f}% "
                f"| {peaks} ({seen}) | {r['rms_db']:.1f} | {r['centroid_hz']:.0f} | {r['onsets_per_s']:.2f} "
                f"| {r['percussive_share']:.2f} | {r['vocal_share']:.2f} | {r['clap_energy']:+.3f} | {r['clap_top']} ({r['clap_top_p']:.2f}) "
                f"| {r['clap_expect_p']:.2f} / {r['clap_expect_margin']:+.3f} |"
            )
    return "\n".join(out)


def real(rs: list[dict]) -> str:
    fam = defaultdict(list)
    for r in rs:
        if "error" not in r:
            fam[r.get("expect") or r.get("family")].append(r)
    out = [
        "| family | n | median bpm (range) | RMS dB | centroid Hz | onsets/s | perc. share | vocal share | CLAP energy | CLAP top = family | median expected p / margin |",
        "|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for f, xs in fam.items():
        med = lambda k: st.median(x[k] for x in xs)
        hits = sum(x["clap_top"] == f for x in xs)
        out.append(
            f"| {f} | {len(xs)} | {med('bpm'):.0f} ({min(x['bpm'] for x in xs):.0f}-{max(x['bpm'] for x in xs):.0f}) | {med('rms_db'):.1f} "
            f"| {med('centroid_hz'):.0f} | {med('onsets_per_s'):.2f} | {med('percussive_share'):.2f} | {med('vocal_share'):.2f} | {med('clap_energy'):+.3f} "
            f"| {hits}/{len(xs)} | {med('clap_expect_p'):.2f} / {med('clap_expect_margin'):+.3f} |"
        )
    return "\n".join(out)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("generated")
    ap.add_argument("--real")
    a = ap.parse_args()
    print(generated(rows(a.generated)))
    if a.real:
        print()
        print(real(rows(a.real)))


if __name__ == "__main__":
    main()
