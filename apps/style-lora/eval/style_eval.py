#!/usr/bin/env python3
"""
Measure whether a song sounds like its style.

For each audio file this reports
  - tempo: librosa beat tracking (with the half- and double-time readings, and, when the bpm that was
    asked for is known, which of the three is closest to it),
  - energy: RMS loudness, loudness spread, percussive share (HPSS), spectral centroid (brightness),
    onset density (onsets per second),
  - vocal share: share of 10 s windows that CLAP hears as sung rather than instrumental (rough),
  - style: zero-shot CLAP similarity against one text label per style family, with the top family.

The bpm asked for and the family the song should sound like are read from a sidecar
`<audio>.json` ({"bpm": 140, "expect": "rock", ...}) when there is one (generate.py writes it), or
from --bpm / --expect.

Usage:
  python style_eval.py FILE_OR_DIR [...] [--out results.jsonl] [--csv results.csv]
                       [--clap-model laion/clap-htsat-unfused] [--device mps|cpu]
  # real reference songs: 60 s from 45 s in, 5 per family
  python style_eval.py --manifest .../music-style-data/manifest.jsonl --per-family 5 --offset 45 --max-seconds 60

Runs on CPU or Apple MPS. See requirements.txt.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import sys
import warnings
from pathlib import Path

import numpy as np

warnings.filterwarnings("ignore")

AUDIO_EXT = {".wav", ".mp3", ".flac", ".m4a", ".ogg", ".opus", ".aac", ".webm"}

# One text label per style family. Keys are what --expect / sidecar "expect" refer to.
FAMILIES: dict[str, str] = {
    "rock": "a high-energy rock song with distorted electric guitars and live drums",
    "bhangra": "a Punjabi bhangra song with dhol and tumbi",
    "ballad": "a slow romantic Bollywood ballad",
    "dance": "an upbeat dance pop / EDM track",
    "ghazal": "an Indian classical ghazal or devotional song",
    "acoustic": "a slow soft acoustic song",
}

VOCAL_LABELS = ("a song with a person singing vocals", "instrumental music with no vocals")
# The axis the "it sounds like a slow tune" complaint is about, apart from the style.
ENERGY_LABELS = ("fast, loud, high-energy music", "slow, calm, soft music")

TEMPO_SR = 22050
# Onset hop for tempo: 256 at 22 kHz is ~1.5 bpm resolution at 140 bpm (512 gives ~3).
HOP = 256
CLAP_SR = 48000
WINDOW_S = 10.0


def load(path: Path, sr: int, max_seconds: float | None, offset: float = 0.0) -> np.ndarray:
    import librosa

    y, _ = librosa.load(str(path), sr=sr, mono=True, offset=offset, duration=max_seconds)
    if offset and len(y) < sr * 20:  # shorter than the offset: take the start instead
        y, _ = librosa.load(str(path), sr=sr, mono=True, duration=max_seconds)
    return y.astype(np.float32)


# ---------- tempo ----------


def tempo_features(y: np.ndarray, sr: int, asked: float | None) -> dict:
    import librosa

    onset_env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=HOP)
    tempo, beats = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr, hop_length=HOP)
    bpm = float(np.atleast_1d(tempo)[0])
    beat_times = librosa.frames_to_time(beats, sr=sr, hop_length=HOP)
    ibi = np.diff(beat_times)
    regularity = float(np.std(ibi) / np.mean(ibi)) if len(ibi) > 2 else float("nan")
    # Same estimate without beat_track's 120 bpm prior pulling it: the strongest tempogram peak.
    ac_tempo = float(np.atleast_1d(librosa.feature.tempo(onset_envelope=onset_env, sr=sr, hop_length=HOP, prior=None))[0])
    # The three strongest periodicities (global autocorrelation tempogram, 50-250 bpm): when the
    # beat tracker lands on an odd multiple, the asked tempo often still shows up here.
    tg = librosa.feature.tempogram(onset_envelope=onset_env, sr=sr, hop_length=HOP, win_length=768).mean(axis=1)
    freqs = librosa.tempo_frequencies(len(tg), sr=sr, hop_length=HOP)
    ok = (freqs >= 50) & (freqs <= 250)
    idx = [i for i in np.argsort(-tg) if ok[i] and 0 < i < len(tg) - 1 and tg[i] >= tg[i - 1] and tg[i] >= tg[i + 1]]
    peaks: list[float] = []
    for i in idx:
        f = float(freqs[i])
        if all(abs(math.log2(f / p)) > 0.04 for p in peaks):
            peaks.append(f)
        if len(peaks) == 3:
            break
    out = {
        "bpm": round(bpm, 1),
        "bpm_half": round(bpm / 2, 1),
        "bpm_double": round(bpm * 2, 1),
        "bpm_noprior": round(ac_tempo, 1),
        "tempo_peaks": [round(p, 1) for p in peaks],
        "beat_cv": round(regularity, 3),
    }
    if asked:
        # Which octave reading of the measured tempo is closest to the one asked for.
        cands = {"x1": bpm, "half": bpm / 2, "double": bpm * 2}
        name, val = min(cands.items(), key=lambda kv: abs(math.log2(kv[1] / asked)))
        out["bpm_asked"] = asked
        out["bpm_ratio"] = round(bpm / asked, 3)
        out["bpm_folded"] = round(val, 1)
        out["bpm_fold"] = name
        # Error in percent after folding: under ~6 % means the song follows the bpm (at some octave).
        out["bpm_err_pct"] = round(100 * (val - asked) / asked, 1)
        # Is the asked tempo (or its half / double) one of the three strongest periodicities at all?
        out["asked_in_peaks"] = any(abs(math.log2(p / (asked * m))) < 0.06 for p in peaks for m in (0.5, 1, 2))
    return out


# ---------- energy ----------


def energy_features(y: np.ndarray, sr: int) -> dict:
    import librosa

    rms = librosa.feature.rms(y=y)[0]
    db = 20 * np.log10(np.maximum(rms, 1e-6))
    active = db > (db.max() - 40)  # ignore silence at the edges
    centroid = librosa.feature.spectral_centroid(y=y, sr=sr)[0]
    onsets = librosa.onset.onset_detect(y=y, sr=sr, units="time")
    dur = len(y) / sr
    harm, perc = librosa.effects.hpss(y)
    pe, he = float(np.sum(perc**2)), float(np.sum(harm**2))
    return {
        "duration_s": round(dur, 1),
        "rms_db": round(float(np.mean(db[active])), 1),
        "rms_db_spread": round(float(np.percentile(db[active], 95) - np.percentile(db[active], 10)), 1),
        "centroid_hz": round(float(np.mean(centroid[active])), 0),
        "onsets_per_s": round(len(onsets) / dur, 2),
        "percussive_share": round(pe / (pe + he + 1e-12), 3),
    }


# ---------- CLAP ----------


class Clap:
    def __init__(self, model_id: str, device: str):
        import torch
        from transformers import ClapModel, ClapProcessor

        self.torch = torch
        self.device = device
        self.model = ClapModel.from_pretrained(model_id).to(device).eval()
        self.proc = ClapProcessor.from_pretrained(model_id)
        self.model_id = model_id
        self.family_keys = list(FAMILIES)
        self.family_emb = self._text(list(FAMILIES.values()))
        self.vocal_emb = self._text(list(VOCAL_LABELS))
        self.energy_emb = self._text(list(ENERGY_LABELS))
        # Fixed softmax temperature (CLIP's 100) so scores compare across models.
        self.scale = 100.0
        self._check()

    def _check(self) -> None:
        """Some CLAP checkpoints load with untrained text towers (laion/larger_clap_music on
        transformers 4.57 and 5.x: every similarity ~0). Refuse those: a 440 Hz sine must match its label."""
        t = np.arange(int(CLAP_SR * WINDOW_S)) / CLAP_SR
        sine = (0.3 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)
        cos = (self._audio([sine]) @ self._text(["a pure sine wave tone", "rock music with electric guitars"]).T)[0].tolist()
        if not cos[0] > cos[1] + 0.1:
            raise RuntimeError(f"CLAP model {self.model_id} fails the sine sanity check {cos}; its weights did not load right")

    def _text(self, texts: list[str]):
        t = self.proc(text=texts, return_tensors="pt", padding=True)
        t = {k: v.to(self.device) for k, v in t.items()}
        with self.torch.no_grad():
            e = self.model.get_text_features(**t)
        e = e if isinstance(e, self.torch.Tensor) else e.pooler_output
        return self.torch.nn.functional.normalize(e, dim=-1)

    def _audio(self, windows: list[np.ndarray]):
        try:  # transformers 4.x names the argument `audios`, 5.x `audio`
            a = self.proc(audios=windows, sampling_rate=CLAP_SR, return_tensors="pt")
        except TypeError:
            a = self.proc(audio=windows, sampling_rate=CLAP_SR, return_tensors="pt")
        a = {k: v.to(self.device) for k, v in a.items()}
        with self.torch.no_grad():
            e = self.model.get_audio_features(**a)
        e = e if isinstance(e, self.torch.Tensor) else e.pooler_output
        return self.torch.nn.functional.normalize(e, dim=-1)

    def score(self, y48: np.ndarray) -> dict:
        torch = self.torch
        n = int(WINDOW_S * CLAP_SR)
        windows = [y48[i : i + n] for i in range(0, max(1, len(y48) - n // 2), n)]
        windows = [w for w in windows if len(w) >= n // 2 and np.sqrt(np.mean(w**2)) > 1e-3] or [y48[:n]]
        embs = torch.cat([self._audio(windows[i : i + 8]) for i in range(0, len(windows), 8)])
        song = torch.nn.functional.normalize(embs.mean(0, keepdim=True), dim=-1)
        cos = (song @ self.family_emb.T)[0]
        prob = torch.softmax(cos * self.scale, dim=-1)
        voc = embs @ self.vocal_emb.T  # windows x 2
        out = {f"clap_{k}": round(float(p), 3) for k, p in zip(self.family_keys, prob.tolist())}
        out.update({f"cos_{k}": round(float(c), 4) for k, c in zip(self.family_keys, cos.tolist())})
        top = int(torch.argmax(prob))
        out["clap_top"] = self.family_keys[top]
        out["clap_top_p"] = round(float(prob[top]), 3)
        out["vocal_share"] = round(float((voc[:, 0] > voc[:, 1]).float().mean()), 2)
        # Cosine to "fast, loud" minus cosine to "slow, calm" (whole-song embedding): > 0 sounds
        # energetic, < 0 sounds slow. A softmax over the pair saturates, so the raw gap is kept.
        en = (song @ self.energy_emb.T)[0]
        out["clap_energy"] = round(float(en[0] - en[1]), 4)
        out["clap_windows"] = len(windows)
        return out


# ---------- driver ----------


def sidecar(path: Path) -> dict:
    for p in (path.with_suffix(path.suffix + ".json"), path.with_suffix(".json")):
        if p.exists() and p != path:
            try:
                return json.loads(p.read_text())
            except json.JSONDecodeError:
                pass
    return {}


def files_in(args: list[str]) -> list[Path]:
    out: list[Path] = []
    for a in args:
        p = Path(a)
        if p.is_dir():
            out += sorted(q for q in p.rglob("*") if q.suffix.lower() in AUDIO_EXT)
        elif p.suffix.lower() in AUDIO_EXT:
            out.append(p)
    return out


def manifest_files(path: str, per_family: int) -> list[tuple[Path, dict]]:
    """Real songs from a music-style-data manifest.jsonl, up to `per_family` per family (bhangra
    songs first in the punjabi family)."""
    root = Path(path).parent
    rows = [json.loads(l) for l in open(path) if l.strip()]
    rows.sort(key=lambda r: r.get("genre") != "bhangra")
    picked: dict[str, list] = {}
    for r in rows:
        f = root / r["file"]
        fam = MANIFEST_FAMILY.get(r.get("family", ""), r.get("family"))
        if f.exists() and len(picked.setdefault(fam, [])) < per_family:
            picked[fam].append((f, {**r, "expect": fam if fam in FAMILIES else None, "family": fam, "source_bpm": r.get("bpm"), "bpm": None}))
    return [x for xs in picked.values() for x in xs]


# music-style-data family names -> FAMILIES keys.
MANIFEST_FAMILY = {"punjabi": "bhangra", "romantic": "ballad", "classical": "ghazal"}


def analyse(path: Path, clap: Clap | None, asked: float | None, expect: str | None, max_seconds: float | None, offset: float = 0.0, meta: dict | None = None) -> dict:
    meta = meta if meta is not None else sidecar(path)
    asked = asked or meta.get("bpm")
    expect = expect or meta.get("expect")
    row: dict = {"file": str(path), "id": meta.get("id", path.stem)}
    for k in ("song", "variant", "arm", "lora", "seed", "family", "genre", "title", "artist", "source_bpm"):
        if k in meta:
            row[k] = meta[k]
    y = load(path, TEMPO_SR, max_seconds, offset)
    row.update(tempo_features(y, TEMPO_SR, float(asked) if asked else None))
    row.update(energy_features(y, TEMPO_SR))
    if clap:
        row.update(clap.score(load(path, CLAP_SR, max_seconds, offset)))
        if expect:
            row["expect"] = expect
            row["clap_expect_p"] = row.get(f"clap_{expect}")
            ranked = sorted(FAMILIES, key=lambda k: -row[f"clap_{k}"])
            row["clap_expect_rank"] = ranked.index(expect) + 1 if expect in ranked else None
            # Cosine of the expected label minus the best other label: > 0 means it wins, and by how much.
            row["clap_expect_margin"] = round(row[f"cos_{expect}"] - max(row[f"cos_{k}"] for k in FAMILIES if k != expect), 4)
    return row


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("paths", nargs="*")
    ap.add_argument("--manifest", help="music-style-data manifest.jsonl: score real songs from it")
    ap.add_argument("--per-family", type=int, default=5, help="with --manifest: songs per family")
    ap.add_argument("--offset", type=float, default=0.0, help="start analysing this many seconds in")
    ap.add_argument("--out", help="append JSON lines here (default: stdout)")
    ap.add_argument("--csv", help="also write a CSV")
    ap.add_argument("--clap-model", default="laion/clap-htsat-unfused")
    ap.add_argument("--no-clap", action="store_true")
    ap.add_argument("--device", default=None, help="mps, cpu (default: mps when available)")
    ap.add_argument("--bpm", type=float, help="bpm asked for (overrides sidecar)")
    ap.add_argument("--expect", choices=list(FAMILIES), help="family the song should sound like")
    ap.add_argument("--max-seconds", type=float, default=None, help="only analyse the start of each file")
    args = ap.parse_args()

    files: list[tuple[Path, dict | None]] = [(f, None) for f in files_in(args.paths)]
    if args.manifest:
        files += manifest_files(args.manifest, args.per_family)
    if not files:
        print("no audio files found", file=sys.stderr)
        return 1
    clap = None
    if not args.no_clap:
        import torch

        device = args.device or ("mps" if torch.backends.mps.is_available() else "cpu")
        clap = Clap(args.clap_model, device)
    rows = []
    out = open(args.out, "a") if args.out else sys.stdout
    for f, meta in files:
        try:
            row = analyse(f, clap, args.bpm, args.expect, args.max_seconds, args.offset, meta)
        except Exception as e:  # keep going over a bad file
            row = {"file": str(f), "error": f"{type(e).__name__}: {e}"}
        if clap:
            row["clap_model"] = clap.model_id
        rows.append(row)
        out.write(json.dumps(row, ensure_ascii=False) + "\n")
        out.flush()
    if args.csv:
        keys: list[str] = []
        for r in rows:
            keys += [k for k in r if k not in keys]
        with open(args.csv, "w", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=keys)
            w.writeheader()
            w.writerows(rows)
    return 0


if __name__ == "__main__":
    sys.exit(main())
