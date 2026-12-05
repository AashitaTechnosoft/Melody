#!/usr/bin/env python3
"""
Markdown tables from style_eval.py output.

  python3 table.py generated.jsonl [--real real.jsonl]

Generated rows are grouped per song, in variant order; real songs are summarised per family
(median tempo / energy, and how often CLAP's top label is the family). Rows from generate.py
--plan lora (with an "arm": base / lora) also get a base-vs-LoRA summary per song. Stdlib only.
"""
from __future__ import annotations

import argparse
import json
import statistics as st
from collections import defaultdict

ORDER = ["a_romantic", "a_energetic", "a_s2", "b_bpm", "c_caption", "c_caption_s2", "d_think", "d_think_cot", "e_steps16", "e_sde", "app", "app_s2", "app_s3"]
SONGS = ["punjabi-rock", "hindi-ballad", "bhangra", "bollywood-dance", "urdu-ghazal"]
ARMS = ["", "base", "lora"]
# With n = 3 seeds a mean margin change under this is within the seed noise seen in RESULTS.md.
NOISE = 0.03


def rows(path: str) -> list[dict]:
    with open(path) as fh:
        return [json.loads(l) for l in fh if l.strip()]


def fmt(v, nd=0):
    if v is None:
        return "-"
    return f"{v:.{nd}f}" if isinstance(v, float) else str(v)


def signed(v) -> str:
    return "-" if v is None else f"{v:+.3f}"


def generated(rs: list[dict]) -> str:
    out = [
        "| song | variant | bpm asked | measured (beat track) | folded / err | tempogram peaks (asked seen) | RMS dB | centroid Hz | onsets/s | perc. share | vocal share | CLAP energy | CLAP top (p) | expected p / margin |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    by = {(r.get("song"), r.get("variant"), r.get("arm", "")): r for r in rs if "error" not in r}
    songs = SONGS + sorted({k[0] for k in by if k[0] not in SONGS and k[0]})
    variants = ORDER + sorted({k[1] for k in by if k[1] not in ORDER and k[1]})
    for s in songs:
        for v0 in variants:
            for arm in ARMS:
                r = by.get((s, v0, arm))
                if not r:
                    continue
                v = f"{v0} {arm}".strip()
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


def lora(rs: list[dict]) -> str:
    """Per song: the mean over seeds of the plain model (base) and with its style LoRA (lora)."""
    by: dict = defaultdict(lambda: defaultdict(list))
    for r in rs:
        if "error" not in r and r.get("arm") in ("base", "lora"):
            by[r["song"]][r["arm"]].append(r)
    if not by:
        return ""
    mean = lambda xs, k: st.mean(x[k] for x in xs if x.get(k) is not None) if any(x.get(k) is not None for x in xs) else None
    out = [
        "| song | LoRA family | arm | n | CLAP margin | expected p | CLAP energy | abs bpm err % | perc. share | onsets/s | top labels | verdict |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for s in SONGS + sorted(k for k in by if k not in SONGS):
        arms = by.get(s)
        if not arms:
            continue
        for arm in ("base", "lora"):
            xs = sorted(arms.get(arm, []), key=lambda x: str(x.get("variant")))
            if not xs:
                continue
            verdict = ""
            if arm == "lora" and arms.get("base"):
                base = {x["variant"]: x for x in arms["base"]}
                pairs = [(x["clap_expect_margin"], base[x["variant"]]["clap_expect_margin"]) for x in xs if x["variant"] in base]
                if pairs:
                    d = st.mean(a - b for a, b in pairs)
                    wins = sum(a > b for a, b in pairs)
                    word = "better" if d > NOISE and wins * 2 > len(pairs) else "worse" if d < -NOISE and wins * 2 < len(pairs) else "no clear change"
                    verdict = f"{word} ({d:+.3f}, wins {wins}/{len(pairs)} seeds)"
            errs = [abs(x["bpm_err_pct"]) for x in xs if x.get("bpm_err_pct") is not None]
            out.append(
                f"| {s} | {xs[0].get('family') or '-'} | {arm} | {len(xs)} | {signed(mean(xs, 'clap_expect_margin'))} | {fmt(mean(xs, 'clap_expect_p'), 2)} "
                f"| {signed(mean(xs, 'clap_energy'))} | {fmt(st.mean(errs) if errs else None, 1)} | {fmt(mean(xs, 'percussive_share'), 2)} "
                f"| {fmt(mean(xs, 'onsets_per_s'), 2)} | {', '.join(str(x.get('clap_top')) for x in xs)} | {verdict} |"
            )
    return "\n".join(out)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("generated")
    ap.add_argument("--real")
    a = ap.parse_args()
    rs = rows(a.generated)
    print(generated(rs))
    lt = lora(rs)
    if lt:
        print()
        print(lt)
    if a.real:
        print()
        print(real(rows(a.real)))


if __name__ == "__main__":
    main()
