#!/usr/bin/env python3
"""
manifest.jsonl -> one ACE-Step LoRA dataset per style family.

For each song in the manifest (see README "Input"):
  1. reads the FLAC (soundfile, no ffmpeg needed),
  2. optionally isolates the vocals with Demucs htdemucs (only to transcribe; the training
     audio stays the full mix),
  3. transcribes the lyrics with faster-whisper (large-v3 by default) in the manifest's
     language, keeping Whisper's own script, and caches the segments,
  4. cuts the song into the training sample(s): the first --max-seconds (default 240, the
     trainer's --max-duration) or, with --clip-seconds N, consecutive N-second clips,
  5. writes each sample as 48 kHz stereo FLAC with its lyrics, caption, bpm, key, time
     signature, duration and language.

Output (per family, under --out):
  <family>/dataset.json    ACE-Step dataset JSON (the Dataset Builder's format, read by
                           `python -m acestep.training_v2.cli.train_fixed --preprocess
                           --dataset-json ...`); audio paths are relative to this file
  <family>/audio/*.flac    the training clips
  <family>/report.json     counts, skipped songs and why
  _transcripts/<id>.json   Whisper segments per song (re-runs reuse them)

Usage:
  python prepare_dataset.py --data-root D:\\songmate-style\\data --out D:\\songmate-style\\datasets
  python prepare_dataset.py ... --families rock,punjabi --limit 5
  python prepare_dataset.py ... --transcriber stub          # no Whisper (tests, dry runs)
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Callable, Iterable, Optional

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import captions  # noqa: E402
import lyrics as lyr  # noqa: E402

TRAIN_SR = 48_000  # ACE-Step VAE rate (acestep/training_v2/preprocess_vae.py TARGET_SR)
WHISPER_SR = 16_000


# --------------------------------------------------------------------------------------------
# Manifest
# --------------------------------------------------------------------------------------------


@dataclass
class Song:
    id: str
    file: str
    family: str
    genre: str
    title: str = ""
    artist: str = ""
    language: str = ""
    vocal: str = ""
    era: str = ""
    duration_s: float = 0.0
    bpm: Optional[float] = None
    key: str = ""
    extra: dict = field(default_factory=dict)


def read_manifest(path: Path) -> tuple[list[Song], list[str]]:
    """Songs from manifest.jsonl, and a note for every line that was skipped.

    The manifest may still be growing: a half-written last line is skipped, not fatal.
    """
    songs: list[Song] = []
    notes: list[str] = []
    seen: set[str] = set()
    with path.open("r", encoding="utf-8") as fh:
        for n, line in enumerate(fh, 1):
            line = line.strip()
            if not line:
                continue
            try:
                d = json.loads(line)
            except json.JSONDecodeError:
                notes.append(f"line {n}: not JSON (still being written?)")
                continue
            missing = [k for k in ("id", "file", "family", "genre") if not d.get(k)]
            if missing:
                notes.append(f"line {n}: missing {', '.join(missing)}")
                continue
            if d["id"] in seen:
                notes.append(f"line {n}: duplicate id {d['id']}")
                continue
            seen.add(d["id"])
            known = {"id", "file", "family", "genre", "title", "artist", "language", "vocal", "era", "duration_s", "bpm", "key"}
            bpm = d.get("bpm")
            songs.append(
                Song(
                    id=str(d["id"]),
                    file=str(d["file"]),
                    family=str(d["family"]),
                    genre=str(d["genre"]),
                    title=str(d.get("title") or ""),
                    artist=str(d.get("artist") or ""),
                    language=str(d.get("language") or ""),
                    vocal=str(d.get("vocal") or ""),
                    era=str(d.get("era") or ""),
                    duration_s=float(d.get("duration_s") or 0.0),
                    bpm=float(bpm) if isinstance(bpm, (int, float)) and bpm > 0 else None,
                    key=str(d.get("key") or ""),
                    extra={k: v for k, v in d.items() if k not in known},
                )
            )
    return songs, notes


# --------------------------------------------------------------------------------------------
# Audio
# --------------------------------------------------------------------------------------------


def read_audio(path: Path, end_s: Optional[float] = None) -> tuple[np.ndarray, int]:
    """(n, channels) float32 and the file's rate; only the first end_s seconds when given."""
    import soundfile as sf

    info = sf.info(str(path))
    frames = -1 if end_s is None else min(info.frames, int(math.ceil(end_s * info.samplerate)))
    x, sr = sf.read(str(path), frames=frames, dtype="float32", always_2d=True)
    return x, sr


def resample(x: np.ndarray, sr_from: int, sr_to: int) -> np.ndarray:
    """Polyphase resampling along axis 0 (scipy; no ffmpeg)."""
    if sr_from == sr_to:
        return x
    from scipy.signal import resample_poly

    g = math.gcd(sr_from, sr_to)
    return resample_poly(x, sr_to // g, sr_from // g, axis=0).astype(np.float32)


def to_stereo(x: np.ndarray) -> np.ndarray:
    if x.shape[1] == 1:
        return np.repeat(x, 2, axis=1)
    return x[:, :2]


def write_flac(path: Path, x: np.ndarray, sr: int) -> None:
    import soundfile as sf

    path.parent.mkdir(parents=True, exist_ok=True)
    peak = float(np.max(np.abs(x))) if x.size else 0.0
    if peak > 1.0:  # resampling can overshoot a little
        x = x / peak
    sf.write(str(path), x, sr, format="FLAC", subtype="PCM_16")


# --------------------------------------------------------------------------------------------
# Vocals (Demucs) and transcription (faster-whisper)
# --------------------------------------------------------------------------------------------


def _windows_cuda_dlls() -> None:
    """Let CTranslate2 find cuBLAS/cuDNN on Windows: torch's own DLLs, and pip nvidia-* wheels."""
    if sys.platform != "win32":
        return
    dirs: list[Path] = []
    try:
        import torch  # noqa: F401  (loading torch first puts its CUDA DLLs in the search path)

        dirs.append(Path(torch.__file__).parent / "lib")
    except ImportError:
        pass
    site = Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"
    if site.is_dir():
        dirs += [p / "bin" for p in site.iterdir() if (p / "bin").is_dir()]
    for d in dirs:
        if d.is_dir():
            os.add_dll_directory(str(d))
            os.environ["PATH"] = f"{d}{os.pathsep}{os.environ.get('PATH', '')}"


class VocalIsolator:
    """Demucs htdemucs vocals, mono, at the input rate (same recipe as apps/stem-split)."""

    def __init__(self, device: str, model_name: str = "htdemucs"):
        import torch
        from demucs.pretrained import get_model

        self.torch = torch
        self.device = device
        self.model = get_model(model_name)
        self.model.eval()
        self.model.to(device)

    def vocals(self, x: np.ndarray, sr: int) -> tuple[np.ndarray, int]:
        from demucs.apply import apply_model

        torch = self.torch
        msr = int(self.model.samplerate)
        wav = torch.from_numpy(to_stereo(resample(x, sr, msr)).T.copy())
        with torch.no_grad():
            ref = wav.mean(0)
            mean, std = ref.mean(), ref.std() + 1e-8
            src = apply_model(self.model, ((wav - mean) / std)[None], device=self.device, split=True, overlap=0.25, progress=False)[0]
            src = src * std + mean
        v = src[list(self.model.sources).index("vocals")].mean(0).cpu().numpy().astype(np.float32)
        if self.device.startswith("cuda"):
            torch.cuda.empty_cache()
        return v[:, None], msr


Transcribe = Callable[[np.ndarray, Optional[str], bool], list[lyr.Segment]]


def whisper_transcriber(model_name: str, device: str, compute_type: str, beam_size: int) -> Transcribe:
    _windows_cuda_dlls()
    from faster_whisper import WhisperModel

    model = WhisperModel(model_name, device=device, compute_type=compute_type)

    def run(audio16k: np.ndarray, language: Optional[str], isolated: bool) -> list[lyr.Segment]:
        # A float32 array goes straight to the model: faster-whisper's decode_audio (PyAV) is
        # never used, so the PyAV>=19 breakage cannot bite here.
        segments, _info = model.transcribe(
            audio16k.reshape(-1).astype(np.float32),
            language=language,
            task="transcribe",
            beam_size=beam_size,
            condition_on_previous_text=False,  # stops one misheard line from looping
            vad_filter=isolated,  # on an isolated vocal, VAD skips the instrumental gaps
            vad_parameters={"min_silence_duration_ms": 700} if isolated else None,
            no_speech_threshold=0.6,
            compression_ratio_threshold=2.4,
            log_prob_threshold=-1.0,
        )
        return [
            lyr.Segment(s.start, s.end, s.text, s.avg_logprob, s.no_speech_prob, s.compression_ratio)
            for s in segments
        ]

    return run


def stub_transcriber(path: Optional[Path]) -> Transcribe:
    """No Whisper: segments from a JSON file {id: [{start,end,text}, ...]} or a fixed verse/chorus."""
    table = json.loads(path.read_text(encoding="utf-8")) if path else {}
    state = {"id": ""}

    def run(audio16k: np.ndarray, language: Optional[str], isolated: bool) -> list[lyr.Segment]:
        if state["id"] in table:
            return [lyr.Segment.from_dict(d) for d in table[state["id"]]]
        dur = len(audio16k) / WHISPER_SR
        lines = ["first line of the verse", "second line of the verse", "this is the chorus", "sing the chorus again"]
        out, t = [], 1.0
        i = 0
        while t + 2.0 < dur:
            text = lines[i % len(lines)] if (i // 2) % 2 == 0 else lines[2 + i % 2]
            out.append(lyr.Segment(t, t + 2.0, text))
            t += 2.2 if i % 2 == 0 else 4.0
            i += 1
        return out

    run.state = state  # type: ignore[attr-defined]
    return run


# --------------------------------------------------------------------------------------------
# Clips and samples
# --------------------------------------------------------------------------------------------


def clip_windows(duration: float, clip_s: float, max_s: float, min_s: float) -> list[tuple[float, float]]:
    """Training windows in seconds: the first max_s seconds, or consecutive clip_s clips."""
    if duration < min_s:
        return []
    if clip_s <= 0:
        return [(0.0, min(duration, max_s))]
    clip_s = min(clip_s, max_s)
    out = []
    t = 0.0
    while t + min_s <= duration:
        out.append((t, min(t + clip_s, duration)))
        t += clip_s
    return out


def build_sample(
    song: Song,
    clip_name: str,
    start: float,
    end: float,
    segments: list[lyr.Segment],
    lyrics_format: str,
    section_tags: bool,
    with_era: bool,
) -> dict:
    lang = captions.language_code(song.language)
    text = lyr.lyrics_text(lyr.window(segments, start, end), section_tags=section_tags)
    is_instrumental = not text
    plain = text or "[Instrumental]"
    lyrics_in = lyr.format_for_encoder(plain, lang) if lyrics_format == "inference" else plain
    bpm = int(round(min(300.0, max(30.0, song.bpm)))) if song.bpm else None  # SongMate clamps 30..300
    return {
        # ACE-Step dataset fields (acestep/training/dataset_builder_modules/models.py AudioSample)
        "id": clip_name,
        "audio_path": f"audio/{clip_name}.flac",
        "filename": f"{clip_name}.flac",
        "caption": captions.caption(song.genre, song.language, song.vocal, song.era, with_era=with_era),
        "genre": captions.genre_caption(song.genre),
        "lyrics": lyrics_in,
        "raw_lyrics": plain,
        "formatted_lyrics": "",
        "bpm": bpm,
        "keyscale": captions.key_scale(song.key),
        "timesignature": captions.time_signature(song.genre) or "",
        "duration": int(round(end - start)),
        "language": lang,
        "is_instrumental": is_instrumental,
        "custom_tag": "",
        "labeled": True,
        "prompt_override": None,
        # ours (both ACE-Step loaders ignore unknown keys)
        "source_id": song.id,
        "family": song.family,
        "songmate_genre": song.genre,
        "title": song.title,
        "artist": song.artist,
        "vocal": song.vocal,
        "era": song.era,
        "clip_start_s": round(start, 3),
        "clip_end_s": round(end, 3),
    }


# --------------------------------------------------------------------------------------------
# Main loop
# --------------------------------------------------------------------------------------------


def transcript_cache(out: Path, song_id: str) -> Path:
    return out / "_transcripts" / f"{song_id}.json"


def load_cached(path: Path, need_end: float, model: str) -> Optional[list[lyr.Segment]]:
    if not path.is_file():
        return None
    try:
        d = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if d.get("model") != model or float(d.get("until_s", 0)) + 0.5 < need_end:
        return None
    return [lyr.Segment.from_dict(s) for s in d.get("segments", [])]


def prepare(args: argparse.Namespace, transcribe: Optional[Transcribe] = None, isolator: Optional[VocalIsolator] = None) -> dict:
    data_root = Path(args.data_root)
    out = Path(args.out)
    manifest = Path(args.manifest) if args.manifest else data_root / "manifest.jsonl"
    songs, notes = read_manifest(manifest)
    for n in notes:
        print(f"[manifest] {n}")

    families = [f.strip() for f in args.families.split(",")] if args.families else list(captions.FAMILIES)
    unknown = [f for f in families if f not in captions.FAMILIES]
    if unknown:
        raise SystemExit(f"unknown family: {', '.join(unknown)} (known: {', '.join(captions.FAMILIES)})")

    by_family: dict[str, list[Song]] = {f: [] for f in families}
    for s in songs:
        if s.family in by_family:
            by_family[s.family].append(s)
    if args.limit:
        by_family = {f: v[: args.limit] for f, v in by_family.items()}

    total = sum(len(v) for v in by_family.values())
    print(f"[prepare] {total} songs in {', '.join(f'{f}={len(v)}' for f, v in by_family.items())}")
    if total == 0:
        return {}

    if transcribe is None and args.transcriber == "whisper":
        print(f"[prepare] loading faster-whisper {args.whisper_model} on {args.device} ({args.compute_type})")
        transcribe = whisper_transcriber(args.whisper_model, args.device, args.compute_type, args.beam_size)
    elif transcribe is None and args.transcriber == "stub":
        transcribe = stub_transcriber(Path(args.stub_lyrics) if args.stub_lyrics else None)
    if isolator is None and args.vocals == "demucs" and args.transcriber == "whisper":
        print(f"[prepare] loading Demucs htdemucs on {args.device}")
        isolator = VocalIsolator(args.device)

    model_key = f"{args.transcriber}:{args.whisper_model}:{args.vocals}" if args.transcriber == "whisper" else args.transcriber
    reports = {}
    for family, fam_songs in by_family.items():
        fam_dir = out / family
        samples: list[dict] = []
        skipped: list[dict] = []
        t_family = time.time()
        for i, song in enumerate(fam_songs, 1):
            t0 = time.time()
            src = data_root / song.file
            if not src.is_file():
                skipped.append({"id": song.id, "reason": f"audio missing: {song.file}"})
                continue
            if song.genre not in captions.FAMILIES[family]:
                print(f"[{family}] note: {song.id} genre {song.genre!r} is not one of this family's genres")
            if song.genre not in captions.GENRE_CAPTION:
                print(f"[{family}] note: {song.id} genre {song.genre!r} has no SongMate caption; the id is used as is")
            try:
                import soundfile as sf

                duration = sf.info(str(src)).duration
                wins = clip_windows(duration, args.clip_seconds, args.max_seconds, args.min_seconds)
                if not wins:
                    skipped.append({"id": song.id, "reason": f"too short ({duration:.1f}s < {args.min_seconds}s)"})
                    continue
                need_end = wins[-1][1]
                x, sr = read_audio(src, need_end)

                segments: list[lyr.Segment] = []
                if args.transcriber != "none":
                    cache = transcript_cache(out, song.id)
                    cached = None if args.retranscribe else load_cached(cache, need_end, model_key)
                    if cached is not None:
                        segments = cached
                    else:
                        if isolator is not None:
                            v, vsr = isolator.vocals(x, sr)
                        else:
                            v, vsr = x.mean(axis=1, keepdims=True), sr
                        a16 = resample(v, vsr, WHISPER_SR)[:, 0]
                        if hasattr(transcribe, "state"):
                            transcribe.state["id"] = song.id  # type: ignore[attr-defined]
                        wlang = captions.language_code(song.language)
                        segments = transcribe(a16, None if wlang == "unknown" else wlang, isolator is not None)
                        cache.parent.mkdir(parents=True, exist_ok=True)
                        cache.write_text(
                            json.dumps(
                                {"id": song.id, "model": model_key, "language": wlang, "until_s": round(need_end, 3),
                                 "segments": [s.to_dict() for s in segments]},
                                ensure_ascii=False, indent=1),
                            encoding="utf-8",
                        )
                    segments = lyr.clean_segments(segments)

                x48 = to_stereo(resample(x, sr, TRAIN_SR))
                song_samples = []
                for k, (a, b) in enumerate(wins, 1):
                    name = song.id if len(wins) == 1 and args.clip_seconds <= 0 else f"{song.id}_c{k:02d}"
                    sample = build_sample(song, name, a, b, segments, args.lyrics_format, args.section_tags == "auto", not args.no_era)
                    if sample["is_instrumental"] and args.transcriber != "none" and args.on_empty == "skip":
                        skipped.append({"id": name, "reason": "no lyrics heard"})
                        continue
                    wav_path = fam_dir / sample["audio_path"]
                    if args.overwrite or not wav_path.is_file():
                        write_flac(wav_path, x48[int(a * TRAIN_SR): int(b * TRAIN_SR)], TRAIN_SR)
                    song_samples.append(sample)
                samples += song_samples
                print(f"[{family}] {i}/{len(fam_songs)} {song.id} {duration:.0f}s -> {len(song_samples)} sample(s), "
                      f"{len(segments)} lines, {time.time() - t0:.1f}s")
            except Exception as exc:  # one bad file must not stop a 500-song run
                skipped.append({"id": song.id, "reason": f"{type(exc).__name__}: {exc}"})
                print(f"[{family}] {song.id} FAILED: {exc}")

        if not samples:
            print(f"[{family}] no samples; dataset.json not written")
            reports[family] = {"samples": 0, "skipped": skipped}
            continue
        dataset = {
            "metadata": {
                "name": f"songmate-{family}",
                "custom_tag": "",
                "tag_position": "prepend",
                "created_at": datetime.now().isoformat(timespec="seconds"),
                "num_samples": len(samples),
                "all_instrumental": False,
                "genre_ratio": 0,
                "songmate": {
                    "family": family,
                    "genres": captions.FAMILIES[family],
                    "lyrics_format": args.lyrics_format,
                    "section_tags": args.section_tags,
                    "clip_seconds": args.clip_seconds,
                    "max_seconds": args.max_seconds,
                    "transcriber": model_key,
                    "manifest": str(manifest),
                },
            },
            "samples": samples,
        }
        fam_dir.mkdir(parents=True, exist_ok=True)
        (fam_dir / "dataset.json").write_text(json.dumps(dataset, ensure_ascii=False, indent=2), encoding="utf-8")
        long_lyrics = [s["id"] for s in samples if len(s["lyrics"]) > 1200]
        report = {
            "family": family,
            "samples": len(samples),
            "songs": len({s["source_id"] for s in samples}),
            "seconds": sum(s["duration"] for s in samples),
            "instrumental_samples": sum(1 for s in samples if s["is_instrumental"]),
            "genres": {g: sum(1 for s in samples if s["songmate_genre"] == g) for g in sorted({s["songmate_genre"] for s in samples})},
            "lyrics_maybe_truncated": long_lyrics,  # the trainer keeps 512 lyric tokens
            "skipped": skipped,
            "minutes_taken": round((time.time() - t_family) / 60, 1),
        }
        (fam_dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        reports[family] = report
        print(f"[{family}] {len(samples)} samples, {report['seconds'] / 60:.0f} min of audio, "
              f"{len(skipped)} skipped -> {fam_dir / 'dataset.json'}")
    return reports


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--data-root", required=True, help="folder with manifest.jsonl and raw/ (audio paths are relative to it)")
    p.add_argument("--manifest", help="manifest path (default: <data-root>/manifest.jsonl)")
    p.add_argument("--out", required=True, help="output folder: <out>/<family>/dataset.json and audio/")
    p.add_argument("--families", help="comma list (default: all 5)")
    p.add_argument("--limit", type=int, default=0, help="at most N songs per family (quick runs)")
    p.add_argument("--transcriber", choices=["whisper", "stub", "none"], default="whisper",
                   help="whisper: faster-whisper; stub: fake lines (tests); none: every sample instrumental")
    p.add_argument("--stub-lyrics", help="with --transcriber stub: JSON {id: [{start,end,text}]}")
    p.add_argument("--whisper-model", default="large-v3")
    p.add_argument("--device", default="cuda", help="cuda or cpu (Whisper and Demucs)")
    p.add_argument("--compute-type", default="float16", help="CTranslate2 type: float16 (GPU), int8 (CPU)")
    p.add_argument("--beam-size", type=int, default=5)
    p.add_argument("--vocals", choices=["demucs", "none"], default="demucs",
                   help="isolate the vocals before Whisper (default demucs; the training audio stays the full mix)")
    p.add_argument("--retranscribe", action="store_true", help="ignore cached transcripts")
    p.add_argument("--clip-seconds", type=float, default=0,
                   help="0: one sample per song (its first --max-seconds); N: consecutive N-second clips")
    p.add_argument("--max-seconds", type=float, default=240, help="longest sample (the trainer truncates at --max-duration 240)")
    p.add_argument("--min-seconds", type=float, default=30, help="shorter songs/clips are skipped")
    p.add_argument("--lyrics-format", choices=["inference", "raw"], default="inference",
                   help="inference: wrap as ACE-Step inference does ('# Languages ... # Lyric ...'); raw: upstream trainer's plain text")
    p.add_argument("--section-tags", choices=["auto", "none"], default="auto", help="[Verse n]/[Chorus] from pauses and repeats")
    p.add_argument("--no-era", action="store_true", help="leave the era out of the caption")
    p.add_argument("--on-empty", choices=["skip", "instrumental"], default="skip",
                   help="a sample with no lyrics heard: skip it (default) or keep it as [Instrumental]")
    p.add_argument("--overwrite", action="store_true", help="rewrite clips that already exist")
    return p


def main(argv: Optional[Iterable[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    reports = prepare(args)
    return 0 if any(r.get("samples") for r in reports.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
