#!/usr/bin/env python3
"""
Render the eval matrix on the live ACE-Step API, one job at a time (it is the production GPU).

  node --experimental-transform-types --no-warnings apps/style-lora/eval/test_songs.ts > baseline.json
  python3 generate.py baseline.json OUT_DIR [--base http://100.119.106.82:8001] [--only ID,...] [--dry-run]

Variants per song (built on today's request from test_songs.ts):
  a_romantic / a_energetic  today's params exactly (mood romantic / energetic, 96 bpm)
  b_bpm                     the song's natural mood, bpm set to the genre-typical tempo
  c_caption                 b_bpm plus a stronger caption (energy and vocal-delivery words)
  d_think                   c_caption with thinking=true (5Hz LM writes the audio codes)
  d_think_cot               d_think plus use_cot_caption=true (LM rewrites the caption too)
  e_steps16                 c_caption with inference_steps 16 (turbo default 8)
  e_sde                     c_caption with infer_method "sde"
  *_s2                      the same request with a second seed

Each file is OUT_DIR/<song>__<variant>.wav with a sidecar .wav.json (request, bpm asked, family
expected, server metas). Existing files are skipped, so a run can be resumed. Stdlib only.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

SEED, SEED2 = 1234, 777

# The mood each test song would naturally be made with.
NATURAL_MOOD = {"punjabi-rock": "energetic", "hindi-ballad": "romantic", "bhangra": "energetic", "bollywood-dance": "energetic"}

STRONG_CAPTION = {
    "punjabi-rock": "hard-hitting Punjabi rock anthem, fast driving tempo, distorted electric guitars with power chords, "
    "pounding live drums, heavy bass, loud and energetic, powerful gritty male rock vocal belting the chorus, Punjabi lyrics",
    "hindi-ballad": "slow romantic Bollywood ballad, slow tempo, soft strings, piano, gentle acoustic guitar, light tabla, "
    "tender and emotional, intimate breathy heartfelt vocal sung softly, Hindi lyrics",
    "bhangra": "high-energy Punjabi bhangra dance track, fast dhol beat driving throughout, tumbi riff, hand claps, "
    "loud and festive, powerful energetic male folk vocal with hoy shouts, Punjabi lyrics",
    "bollywood-dance": "upbeat Bollywood dance party anthem, fast four-on-the-floor beat, punchy drums, dhol, synths, brass hits, "
    "claps, loud club energy, powerful energetic vocal, Hindi lyrics",
}

# (song, variant) pairs to render, in order. 29 jobs.
PLAN: list[tuple[str, str]] = (
    [(s, v) for s in NATURAL_MOOD for v in ("a_romantic", "a_energetic", "b_bpm", "c_caption")]
    + [("punjabi-rock", "d_think"), ("bhangra", "d_think"), ("punjabi-rock", "d_think_cot")]
    + [("punjabi-rock", "e_steps16"), ("punjabi-rock", "e_sde")]
    + [(s, "a_s2") for s in NATURAL_MOOD]
    + [(s, "c_caption_s2") for s in NATURAL_MOOD]
)


def build(song: dict, variant: str) -> dict:
    sid = song["id"]
    natural = song["params"][NATURAL_MOOD[sid]]
    seed = SEED2 if variant.endswith("_s2") else SEED
    base = variant.removesuffix("_s2")
    if base == "a":  # second seed of today's request in the song's natural mood
        p = dict(natural)
    elif base in ("a_romantic", "a_energetic"):
        p = dict(song["params"][base[2:]])
    else:
        p = dict(natural, bpm=song["genreBpm"])
        if base != "b_bpm":
            p["prompt"] = STRONG_CAPTION[sid]
        if base == "d_think":
            p["thinking"] = True
        elif base == "d_think_cot":
            p.update(thinking=True, use_cot_caption=True)
        elif base == "e_steps16":
            p["inference_steps"] = 16
        elif base == "e_sde":
            p["infer_method"] = "sde"
    p.update(use_random_seed=False, seed=seed)
    return p


def call(base: str, path: str, body: dict | None = None) -> dict:
    req = urllib.request.Request(
        base + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"content-type": "application/json"} if body is not None else {},
        method="POST" if body is not None else "GET",
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        out = json.loads(r.read().decode())
    if out.get("code") not in (None, 200) or out.get("error"):
        raise RuntimeError(f"{path}: {out.get('error')}")
    return out["data"]


def wait_idle(base: str, max_wait_s: float = 600) -> None:
    """Don't queue behind or in front of real users: wait while the server has work."""
    started = time.time()
    while time.time() - started < max_wait_s:
        jobs = call(base, "/v1/stats")["jobs"]
        if jobs.get("queued", 0) == 0 and jobs.get("running", 0) == 0:
            return
        print(f"  server busy ({jobs}); waiting", flush=True)
        time.sleep(10)


def render(base: str, params: dict) -> tuple[bytes, dict]:
    task = call(base, "/release_task", params)["task_id"]
    started = time.time()
    while True:
        time.sleep(2)
        item = call(base, "/query_result", {"task_id_list": [task]})[0]
        if item["status"] == 1:
            res = json.loads(item["result"]) if isinstance(item["result"], str) else item["result"]
            first = next(r for r in res if r.get("file"))
            with urllib.request.urlopen(urllib.parse.urljoin(base + "/", first["file"]), timeout=120) as r:
                audio = r.read()
            meta = {k: v for k, v in first.items() if k != "file"}
            meta["elapsed_s"] = round(time.time() - started, 1)
            return audio, meta
        if item["status"] == 2:
            raise RuntimeError(f"task failed: {item.get('result')}")
        if time.time() - started > 600:
            raise TimeoutError(task)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("baseline")
    ap.add_argument("out")
    ap.add_argument("--base", default="http://100.119.106.82:8001")
    ap.add_argument("--only", help="comma-separated song__variant ids")
    ap.add_argument("--max-jobs", type=int, default=30)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    songs = {s["id"]: s for s in json.loads(Path(args.baseline).read_text())["songs"]}
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    only = set(args.only.split(",")) if args.only else None
    done = 0
    for sid, variant in PLAN:
        name = f"{sid}__{variant}"
        if only and name not in only:
            continue
        wav = out / f"{name}.wav"
        side = out / f"{name}.wav.json"
        if wav.exists() or side.exists():
            continue
        params = build(songs[sid], variant)
        if args.dry_run:
            print(name, json.dumps({k: v for k, v in params.items() if k != "lyrics"}, ensure_ascii=False))
            continue
        if done >= args.max_jobs:
            print("job limit reached")
            break
        wait_idle(args.base)
        print(f"{name}: bpm {params['bpm']}", flush=True)
        meta = {"id": name, "song": sid, "variant": variant, "seed": params["seed"], "bpm": params["bpm"], "expect": songs[sid]["expect"], "request": params}
        done += 1
        try:
            audio, res = render(args.base, params)
            wav.write_bytes(audio)
            meta["result"] = res
            print(f"  ok in {res['elapsed_s']} s", flush=True)
        except Exception as e:
            meta["error"] = f"{type(e).__name__}: {e}"
            print(f"  ERROR {meta['error']}", flush=True)
        side.write_text(json.dumps(meta, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
