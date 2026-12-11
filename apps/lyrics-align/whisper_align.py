"""
Times the known lines of a song against its vocal (Whisper large-v3 + stable-ts).

    whisper_align.py <audio> --language hi [--model large-v3] [--listen-model large-v3-turbo]
                     [--device cpu|mps|cuda|auto] [--listen all|none|auto] [--until <s>]
        stdin: {"lines": ["line", ...], "prior": [[startMs, endMs], ...], "listen": [[startMs, endMs], ...]}
        stdout: {"lines": [{"startMs", "endMs", "score", "words": [{"startMs", "endMs", "p"}, ...]}, ...],
                 "words": [{"text", "startMs", "endMs"}, ...], "listened": [[startMs, endMs], ...]}

One entry per line, in order. `score` (0..1) is the mean probability Whisper gives the line's words
at that place. A line's `words` are its own words (split on spaces) where Whisper places them, with
the probability `p` of each; left out when they can't be lined up with the line's text. Whisper always
places every line, also one that is not sung: the caller decides from the score and the length which
to believe (apps/api/src/music/timing.ts).

`words` is what Whisper hears without being told the lines, to find the ones that are skipped or
misplaced. Writing them down is the slow half, so `--listen` says where:
  all   the whole audio (the default; `listened` is left out);
  none  nowhere;
  auto  only around the lines Whisper is unsure of or placed far from their `prior` time (e.g. the
        times of synced lyrics), and in the stretches given as `listen` (singing without lines).
        `listened` says where it listened; it is left out when that came to most of the audio anyway.
Empty when writing down fails, and then `heardError` says why (the API logs it).

Word times are Whisper's, which are made for speech, not singing: one word ends where the next
starts, so a held word's end is only where Whisper put the boundary; a line's last word often runs
on over the breath after it, up to the next line; and in `words` the first word after a pause starts
at most about 1.4 s before its end (faster-whisper clamps it), late when it is held. The API puts the
ends where the voice stops and pulls late starts onto the singing with the vocal's pitch
(placeWords in apps/api/src/music/timing.ts); nothing here can hear the voice better than that.

`--listen-model` writes the words down with another model than the one that aligns (default: the
same). large-v3-turbo writes down four times faster than large-v3 and as well for this; large-v3
aligns better. `--until 247` uses the audio up to there only (the rest is a copy the caller times
itself). `--device auto` uses Apple's GPU (mps) on a Mac and the CPU elsewhere; when the GPU fails,
the CPU is used. How long each half took goes to stderr.

Whisper large-v3, faster-whisper and stable-ts are MIT, so this may be used commercially (unlike
align.py's model).
"""

from __future__ import annotations

import argparse
import contextlib
import json
import platform
import sys
import time

import stable_whisper
from whisper.audio import load_audio

RATE = 16000
# --listen auto: a line is unsure below this score or this far from its prior; listened to with this
# much around it; when the stretches come to this share of the audio, all of it is listened to.
UNSURE_SCORE = 0.5
FAR_MS = 2500
AROUND_MS = 3000
MOST = 0.7


def heard_words(model, audio, language: str, clips: list[float] | None) -> tuple[list[dict], str | None]:
    """What Whisper hears unprompted, and why not when it can't."""
    try:
        extra = {"clip_timestamps": clips} if clips else {}
        segments, _ = model.transcribe_original(audio, language=language, word_timestamps=True, condition_on_previous_text=False, **extra)
        words = [{"text": w.word.strip(), "startMs": round(w.start * 1000), "endMs": round(w.end * 1000)} for s in segments for w in s.words or []]
        return words, None
    except Exception as err:  # the lines alone are still worth having
        print(f"could not write down the words: {err}", file=sys.stderr)
        return [], f"{type(err).__name__}: {err}"


def device_for(name: str) -> tuple[str, str]:
    """The device and number format: int8 on the CPU; on a GPU int8 weights with float16 maths."""
    if name == "auto":
        name = "mps" if sys.platform == "darwin" and platform.machine() == "arm64" else "cpu"
    if name in ("mps", "cuda"):
        return name, "int8_float16"
    return "cpu", "int8"


def unsure_spans(lines: list[dict], prior: list | None, extra: list, total_ms: int) -> list[list[int]] | None:
    """Where to listen for --listen auto, merged; None when that is most of the audio."""
    spans = [[max(0, int(a)), min(total_ms, int(b))] for a, b in extra]
    for i, line in enumerate(lines):
        p = prior[i] if prior and i < len(prior) else None
        far = p is not None and abs(line["startMs"] - p[0]) > FAR_MS
        if line["score"] < UNSURE_SCORE or far:
            a = min(line["startMs"], p[0] if p else line["startMs"]) - AROUND_MS
            b = max(line["endMs"], p[1] if p else line["endMs"]) + AROUND_MS
            spans.append([max(0, a), min(total_ms, b)])
    merged: list[list[int]] = []
    for a, b in sorted(s for s in spans if s[1] > s[0]):
        if merged and a <= merged[-1][1] + AROUND_MS:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    if sum(b - a for a, b in merged) >= MOST * total_ms:
        return None
    return merged


def main() -> None:
    args = argparse.ArgumentParser()
    args.add_argument("audio")
    args.add_argument("--language", required=True)
    args.add_argument("--model", default="large-v3")
    args.add_argument("--listen-model")
    args.add_argument("--device", default="cpu")
    args.add_argument("--listen", default="all", choices=["all", "none", "auto"])
    args.add_argument("--until", type=float)
    opts = args.parse_args()
    given = json.load(sys.stdin)
    lines = [" ".join(line.split()) for line in given["lines"]]
    if not lines or not all(lines):
        raise SystemExit("every line needs words")
    # Progress bars and notices go to stderr: stdout is for the answer only.
    with contextlib.redirect_stdout(sys.stderr):
        device, compute = device_for(opts.device)
        began = time.monotonic()
        # 16 kHz samples, as Whisper reads them, decoded once for both halves. With ffmpeg (Whisper's own
        # load_audio), not faster-whisper's decode_audio: that uses PyAV, and PyAV 19 dropped an argument it
        # passes, so on a server with PyAV 19 nothing could be decoded.
        audio = load_audio(opts.audio)
        if opts.until:
            audio = audio[: int(opts.until * RATE)]
        model = stable_whisper.load_faster_whisper(opts.model, device=device, compute_type=compute)
        loaded = time.monotonic()
        try:
            result = model.align(audio, "\n".join(lines), language=opts.language, original_split=True, verbose=None)
        except Exception as err:
            if device == "cpu":
                raise
            # Apple's GPU support is new in CTranslate2: when it fails, the CPU still works.
            print(f"[whisper] {device} failed ({err}); using the CPU", file=sys.stderr)
            device, compute = device_for("cpu")
            model = stable_whisper.load_faster_whisper(opts.model, device=device, compute_type=compute)
            result = model.align(audio, "\n".join(lines), language=opts.language, original_split=True, verbose=None)
        aligned = time.monotonic()
        segments = result.segments if result else []
        if len(segments) != len(lines):
            raise SystemExit(f"{len(segments)} lines came back for {len(lines)}")
        out = []
        for text, segment in zip(lines, segments):
            words = segment.words
            line = {
                "startMs": round(segment.start * 1000),
                "endMs": round(segment.end * 1000),
                "score": round(sum(w.probability or 0 for w in words) / max(1, len(words)), 3),
            }
            timed = line_words(text, words)
            if timed:
                line["words"] = timed
            out.append(line)
        listened = None
        if opts.listen == "auto":
            listened = unsure_spans(out, given.get("prior"), given.get("listen") or [], round(len(audio) / RATE * 1000))
        if opts.listen == "none" or listened == []:
            heard, heard_error = [], None
        else:
            clips = [x / 1000 for span in listened for x in span] if listened else None
            listener = model
            if opts.listen_model and opts.listen_model != opts.model:
                del model  # one model in memory at a time
                listener = stable_whisper.load_faster_whisper(opts.listen_model, device=device, compute_type=compute)
            heard, heard_error = heard_words(listener, audio, opts.language, clips)
        done = time.monotonic()
        where = "all" if listened is None else f"{sum(b - a for a, b in listened) / 1000:.0f} s"
        print(f"[whisper] {opts.model}{' + ' + opts.listen_model if opts.listen_model else ''} on {device}: loaded in {loaded - began:.1f} s, aligned in {aligned - loaded:.1f} s, wrote down ({where}) in {done - aligned:.1f} s", file=sys.stderr)
    answer = {"lines": out, "words": heard}
    if listened is not None or opts.listen == "none":
        answer["listened"] = listened or []
    if heard_error:
        answer["heardError"] = heard_error
    json.dump(answer, sys.stdout)


def line_words(text: str, words) -> list[dict] | None:
    """Where each word of the line (split on spaces, as the app splits it) is, with how sure Whisper is.

    stable-ts may split a line differently from the spaces; then each of our words takes the first of
    its pieces that starts inside it, and the end of the last. None when the letters don't line up."""
    ours = text.split()
    pieces = [(w.word.strip(), w.start, w.end, w.probability or 0) for w in words if w.word.strip()]
    if len(pieces) == len(ours):
        return [{"startMs": round(s * 1000), "endMs": round(e * 1000), "p": round(p, 2)} for _, s, e, p in pieces]
    if "".join(ours) != "".join(p[0] for p in pieces):
        return None
    out, at, k = [], 0, 0
    for word in ours:
        end = at + len(word)
        mine = []
        while k < len(pieces) and at < end:
            mine.append(pieces[k])
            at += len(pieces[k][0])
            k += 1
        if not mine or at != end:
            return None
        out.append({"startMs": round(mine[0][1] * 1000), "endMs": round(mine[-1][2] * 1000), "p": round(min(m[3] for m in mine), 2)})
    return out


if __name__ == "__main__":
    main()
