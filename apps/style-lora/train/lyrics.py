"""
Whisper segments -> ACE-Step lyrics text.

- Drops what Whisper makes up on music: low-confidence segments, subtitle credits, endless
  repeats of one line.
- Keeps Whisper's own script (Devanagari for Hindi, Gurmukhi for Punjabi, Urdu letters for
  Urdu): the trainer takes any Unicode text; see README "Lyrics".
- Groups lines into paragraphs at pauses and tags them the way SongMate writes lyrics
  ("[Verse 1]", "[Chorus]"): a paragraph that comes back (about the same words) is the chorus.
- format_for_encoder() wraps the lyrics the way ACE-Step's inference does
  (acestep/core/generation/handler/prompt_utils.py:27-29), so the precomputed lyric
  embeddings match what the model sees when SongMate generates.
"""

from __future__ import annotations

import difflib
import re
import unicodedata
from dataclasses import dataclass
from typing import Iterable, Optional


@dataclass
class Segment:
    start: float
    end: float
    text: str
    avg_logprob: float = 0.0
    no_speech_prob: float = 0.0
    compression_ratio: float = 1.0

    @classmethod
    def from_dict(cls, d: dict) -> "Segment":
        return cls(
            start=float(d["start"]),
            end=float(d["end"]),
            text=str(d.get("text", "")),
            avg_logprob=float(d.get("avg_logprob", 0.0)),
            no_speech_prob=float(d.get("no_speech_prob", 0.0)),
            compression_ratio=float(d.get("compression_ratio", 1.0)),
        )

    def to_dict(self) -> dict:
        return {
            "start": round(self.start, 3),
            "end": round(self.end, 3),
            "text": self.text,
            "avg_logprob": round(self.avg_logprob, 4),
            "no_speech_prob": round(self.no_speech_prob, 4),
            "compression_ratio": round(self.compression_ratio, 4),
        }


# Phrases Whisper writes on music or silence (from video subtitles it was trained on).
_JUNK = re.compile(
    r"(subscribe|thanks? for watching|thank you for watching|like and share|amara\.org|subtitles? by|"
    r"captions? by|transcribed by|www\.|\.com\b|♪|♫|\[music\]|\(music\)|music playing|"
    r"सब्सक्राइब|देखने के लिए धन्यवाद)",
    re.IGNORECASE,
)


def _norm(text: str) -> str:
    """Letters and digits only, lower case (for repeat and chorus checks)."""
    text = unicodedata.normalize("NFC", text).lower()
    return "".join(ch for ch in text if unicodedata.category(ch)[0] in "LMN")


def clean_segments(
    segments: Iterable[Segment],
    min_logprob: float = -1.0,
    max_no_speech: float = 0.6,
    max_compression: float = 2.4,
    max_repeats: int = 4,
) -> list[Segment]:
    """Segments worth keeping as lyrics, in time order."""
    out: list[Segment] = []
    run = 0
    for s in sorted(segments, key=lambda s: s.start):
        text = " ".join(s.text.split()).strip(" -–—")
        if not _norm(text):
            continue
        if _JUNK.search(text):
            continue
        if s.compression_ratio > max_compression:  # "la la la la ..." loops
            continue
        if s.avg_logprob < min_logprob and s.no_speech_prob > max_no_speech:
            continue
        if out and _norm(out[-1].text) == _norm(text):
            run += 1
            if run >= max_repeats:  # a line sung 4 times in a row is fine; 10 is a Whisper loop
                continue
        else:
            run = 0
        out.append(Segment(s.start, s.end, text, s.avg_logprob, s.no_speech_prob, s.compression_ratio))
    return out


def window(segments: Iterable[Segment], start: float, end: float) -> list[Segment]:
    """Segments whose middle lies in [start, end), shifted to the clip's own time."""
    out = []
    for s in segments:
        mid = (s.start + s.end) / 2
        if start <= mid < end:
            out.append(Segment(max(0.0, s.start - start), min(end, s.end) - start, s.text,
                               s.avg_logprob, s.no_speech_prob, s.compression_ratio))
    return out


def paragraphs(segments: list[Segment], gap_s: float = 2.5) -> list[list[Segment]]:
    """Lines grouped at pauses of at least gap_s seconds."""
    paras: list[list[Segment]] = []
    for s in segments:
        if paras and s.start - paras[-1][-1].end < gap_s:
            paras[-1].append(s)
        else:
            paras.append([s])
    return paras


def _similar(a: str, b: str) -> bool:
    if not a or not b:
        return False
    return difflib.SequenceMatcher(None, a, b, autojunk=False).ratio() >= 0.75


def lyrics_text(segments: list[Segment], section_tags: bool = True, gap_s: float = 2.5) -> str:
    """Lyrics as SongMate writes them: one line per segment, "[Verse n]"/"[Chorus]" per paragraph."""
    paras = paragraphs(segments, gap_s)
    if not paras:
        return ""
    if not section_tags:
        return "\n\n".join("\n".join(s.text for s in p) for p in paras)
    keys = [_norm(" ".join(s.text for s in p)) for p in paras]
    chorus = [any(i != j and _similar(keys[i], keys[j]) for j in range(len(keys))) for i in range(len(keys))]
    out: list[str] = []
    verse = 0
    for p, is_chorus in zip(paras, chorus):
        if is_chorus:
            tag = "[Chorus]"
        else:
            verse += 1
            tag = f"[Verse {verse}]"
        if out:
            out.append("")
        out.append(tag)
        out.extend(s.text for s in p)
    return "\n".join(out)


def format_for_encoder(lyrics: str, language: str) -> str:
    """ACE-Step's inference lyric input (prompt_utils.py:27-29), for the lyric encoder."""
    return f"# Languages\n{language}\n\n# Lyric\n{lyrics}<|endoftext|>"


def is_wrapped(lyrics: Optional[str]) -> bool:
    return bool(lyrics) and lyrics.startswith("# Languages\n")
