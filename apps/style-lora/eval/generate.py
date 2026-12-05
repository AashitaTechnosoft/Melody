#!/usr/bin/env python3
"""
Render the eval matrix on the live ACE-Step API, one job at a time (it is the production GPU).

  node --experimental-transform-types --no-warnings apps/style-lora/eval/test_songs.ts > baseline.json
  python3 generate.py baseline.json OUT_DIR [--base http://100.119.106.82:8001] [--only ID,...] [--dry-run]

Style LoRA plan (--plan lora): every song as a user gets it (params.app: the genre's medium tempo, the
song's natural mood) with seeds 1234, 777 and 4242, rendered on the plain model (OUT_DIR/<song>__app[_sN]__base)
and, with --loras, with the LoRA of the song's family (…__lora). Songs whose family has no LoRA in
--loras get only the base renders. --loras takes the same text as ACESTEP_STYLE_LORAS
(family=path[@scale], comma-separated; a path without a slash is a folder in --lora-dir):

  python3 generate.py baseline.json OUT_DIR --plan lora                       # base arm only
  python3 generate.py baseline.json OUT_DIR --plan lora --loras "rock=D:/songmate-style/output/rock/final,punjabi=…"
  python3 generate.py baseline.json OUT_DIR --plan lora --loras "…" --dry-run # print, touch nothing

The ACE-Step server has one LoRA for every job (POST /v1/lora/load|scale|unload), so while this runs a
real user's song is rendered with whatever the eval has loaded. It waits for an idle server before each
job, and puts the plain model back when it ends (also on Ctrl-C or an error).

Prompt A/B variants per song (--plan ab, the default; built on today's request from test_songs.ts):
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
import hashlib
import json
import sys
import time
import urllib.error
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
PLAN_AB: list[tuple[str, str]] = (
    [(s, v) for s in NATURAL_MOOD for v in ("a_romantic", "a_energetic", "b_bpm", "c_caption")]
    + [("punjabi-rock", "d_think"), ("bhangra", "d_think"), ("punjabi-rock", "d_think_cot")]
    + [("punjabi-rock", "e_steps16"), ("punjabi-rock", "e_sde")]
    + [(s, "a_s2") for s in NATURAL_MOOD]
    + [(s, "c_caption_s2") for s in NATURAL_MOOD]
)


FAMILIES = ("rock", "punjabi", "romantic", "dance", "classical")
LORA_SEEDS = {"app": SEED, "app_s2": SEED2, "app_s3": 4242}


def parse_loras(spec: str, lora_dir: str | None, default_scale: float = 1.0) -> dict[str, dict]:
    """ACESTEP_STYLE_LORAS syntax (apps/api/src/config.ts loadStyleLoras) -> {family: {path, scale, adapter}}."""
    out: dict[str, dict] = {}
    d = lora_dir.rstrip("/\\") if lora_dir else None
    for item in [x.strip() for x in (spec or "").split(",") if x.strip()]:
        fam, sep, rest = item.partition("=")
        fam, rest = fam.strip(), rest.strip()
        if not sep or fam not in FAMILIES or not rest:
            raise SystemExit(f"--loras: bad item {item!r} (family=path[@scale], families: {', '.join(FAMILIES)})")
        path, scale = rest, default_scale
        if "@" in rest and not any(c in rest.rsplit("@", 1)[1] for c in "/\\"):
            path, raw = rest.rsplit("@", 1)
            scale = float(raw)
            if not 0 <= scale <= 1:
                raise SystemExit(f"--loras {fam}: scale {raw} is not 0..1")
        if d and "/" not in path and "\\" not in path:
            sep = "\\" if "\\" in d else "/"
            path = d + sep + path
        # Not the API's adapter names (style-lora.ts), so the two never mistake each other's adapter.
        adapter = f"eval-{fam}-{hashlib.sha1(path.encode()).hexdigest()[:8]}"
        out[fam] = {"family": fam, "path": path, "scale": scale, "adapter": adapter}
    return out


def plan_lora(songs: dict, loras: dict) -> list[tuple[str, str, str]]:
    """(song, variant, arm) in render order: all base renders, then the LoRA renders grouped by family."""
    base = [(sid, v, "base") for sid in songs for v in LORA_SEEDS]
    with_lora = [(sid, v, "lora") for fam in FAMILIES for sid, s in songs.items() if s.get("loraFamily") == fam and fam in loras for v in LORA_SEEDS]
    return base + with_lora


class LoraState:
    """Puts one LoRA (or none) on the server, like the API's StyleLoraSwitch, and remembers to undo it."""

    def __init__(self, base: str, dry: bool):
        self.base, self.dry, self.touched, self.current = base, dry, False, None

    def ensure(self, lora: dict | None) -> None:
        want = lora["adapter"] if lora else None
        if self.dry:
            if want != self.current:
                print(f"  [dry-run] would {'load ' + lora['path'] + ' @' + str(lora['scale']) if lora else 'unload any LoRA'}")
            self.current = want
            return
        st = call(self.base, "/v1/lora/status")
        names = list((st.get("scales") or {}).keys())
        if lora and st.get("lora_loaded") and st.get("use_lora") and names == [want] and abs(st["scales"][want] - lora["scale"]) < 1e-3:
            self.current = want
            return
        if not lora and not st.get("lora_loaded"):
            self.current = None
            return
        if st.get("lora_loaded"):
            if not self.touched and not any(n.startswith("eval-") for n in names):
                print(f"  note: the server had LoRA {names} loaded (not ours); unloading it", flush=True)
            call(self.base, "/v1/lora/unload", {})
            self.touched = True
        self.current = None
        if lora:
            t = time.time()
            self.touched = True
            call(self.base, "/v1/lora/load", {"lora_path": lora["path"], "adapter_name": want})
            if lora["scale"] != 1:
                call(self.base, "/v1/lora/scale", {"scale": lora["scale"], "adapter_name": want})
            st = call(self.base, "/v1/lora/status")
            if not (st.get("use_lora") and want in (st.get("scales") or {})):
                raise RuntimeError(f"LoRA {want} not on after load: {st}")
            self.current = want
            print(f"  {lora['family']} LoRA on ({lora['path']} @{lora['scale']}) in {time.time() - t:.1f} s", flush=True)

    def restore(self) -> None:
        """Leave the server on the plain model if this run changed it."""
        if self.dry or not self.touched:
            return
        try:
            if call(self.base, "/v1/lora/status").get("lora_loaded"):
                call(self.base, "/v1/lora/unload", {})
            print("LoRA unloaded: the server is back on the plain model", flush=True)
        except Exception as e:  # noqa: BLE001
            print(f"WARNING: could not unload the eval LoRA ({e}); POST {self.base}/v1/lora/unload by hand", flush=True)


def build(song: dict, variant: str) -> dict:
    sid = song["id"]
    if variant in LORA_SEEDS:  # the style LoRA plan: the request a user gets, per seed
        p = dict(song["params"]["app"])
        p.update(use_random_seed=False, seed=LORA_SEEDS[variant])
        return p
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


def call(base: str, path: str, body: dict | None = None, timeout: float = 300) -> dict:
    req = urllib.request.Request(
        base + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"content-type": "application/json"} if body is not None else {},
        method="POST" if body is not None else "GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            out = json.loads(r.read().decode())
    except urllib.error.HTTPError as e:  # /v1/lora/load answers 400/500 with {"detail": "..."}
        raise RuntimeError(f"{path}: HTTP {e.code} {e.read().decode(errors='replace')[:300]}") from None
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
    ap.add_argument("--plan", choices=["ab", "lora"], default="ab", help="ab: prompt variants (RESULTS.md); lora: base vs style LoRA")
    ap.add_argument("--loras", default="", help="--plan lora: family=path[@scale],... as in ACESTEP_STYLE_LORAS (paths on the GPU box)")
    ap.add_argument("--lora-dir", help="folder for --loras paths without a slash")
    ap.add_argument("--lora-scale", type=float, default=1.0, help="scale of --loras without their own @scale")
    ap.add_argument("--songs", help="comma-separated song ids (default: all)")
    ap.add_argument("--only", help="comma-separated output names (song__variant, or song__variant__arm)")
    ap.add_argument("--max-jobs", type=int, default=40)
    ap.add_argument("--dry-run", action="store_true", help="print the plan and LoRA switches; no server calls")
    args = ap.parse_args()

    songs = {s["id"]: s for s in json.loads(Path(args.baseline).read_text())["songs"]}
    if args.songs:
        keep = set(args.songs.split(","))
        songs = {k: v for k, v in songs.items() if k in keep}
    loras = parse_loras(args.loras, args.lora_dir, args.lora_scale) if args.loras else {}
    if args.plan == "lora":
        for fam, l in loras.items():
            print(f"{fam}: {l['path']} @{l['scale']} as {l['adapter']}")
        plan = plan_lora(songs, loras)
    else:
        if loras:
            raise SystemExit("--loras is for --plan lora")
        plan = [(s, v, "") for s, v in PLAN_AB if s in songs]
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    only = set(args.only.split(",")) if args.only else None
    state = LoraState(args.base, args.dry_run)
    failed: dict[str, str] = {}  # family -> why its LoRA did not load; its LoRA renders are skipped
    done = 0
    try:
        for sid, variant, arm in plan:
            name = f"{sid}__{variant}" + (f"__{arm}" if arm else "")
            if only and name not in only and f"{sid}__{variant}" not in only:
                continue
            wav = out / f"{name}.wav"
            side = out / f"{name}.wav.json"
            if wav.exists() or side.exists():
                continue
            song = songs[sid]
            params = build(song, variant)
            lora = loras.get(song.get("loraFamily") or "") if arm == "lora" else None
            if args.dry_run:
                if args.plan == "lora":
                    state.ensure(lora)
                print(name, json.dumps({k: v for k, v in params.items() if k != "lyrics"}, ensure_ascii=False))
                continue
            if done >= args.max_jobs:
                print("job limit reached")
                break
            if lora and lora["family"] in failed:
                continue
            wait_idle(args.base)
            if args.plan == "lora":
                try:
                    state.ensure(lora)
                except Exception as e:  # noqa: BLE001
                    if not lora:
                        raise
                    # Never fall back to the plain model here: that would read as "the LoRA changes nothing".
                    failed[lora["family"]] = f"{type(e).__name__}: {e}"
                    print(f"  SKIP the {lora['family']} LoRA renders: it did not load ({failed[lora['family']]})", flush=True)
                    continue
            print(f"{name}: bpm {params['bpm']}", flush=True)
            meta = {"id": name, "song": sid, "variant": variant, "seed": params["seed"], "bpm": params["bpm"], "expect": song["expect"], "request": params}
            if arm:
                meta.update(arm=arm, family=song.get("loraFamily"), genre=song.get("genre"))
                if lora:
                    meta["lora"] = {k: lora[k] for k in ("path", "scale", "adapter")}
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
    finally:
        state.restore()
    for fam, why in failed.items():
        print(f"NOT MEASURED: the {fam} LoRA did not load: {why}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
