"""
YouTube lookups and audio downloads for catalog songs, run on the GPU box because YouTube blocks
the API server's data-centre address ("Sign in to confirm you're not a bot"); the office line is
not blocked. Only the standard library: yt-dlp runs as a separate process.

PRIVATE TESTING ONLY: downloading from YouTube breaks its terms and the songs' copyright.

Environment: YTDLP (the yt-dlp command; default: this Python's `-m yt_dlp`, so
`pip install "yt-dlp[default]"` into the venv is enough), YTDLP_TIMEOUT_S (300).
"""

from __future__ import annotations

import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import uuid
from pathlib import Path

VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
TIMEOUT_S = int(os.environ.get("YTDLP_TIMEOUT_S", "300"))
MAX_AUDIO_BYTES = 150 << 20
AUDIO_TYPES = {"m4a": "audio/mp4", "mp4": "audio/mp4", "webm": "audio/webm", "opus": "audio/ogg",
               "ogg": "audio/ogg", "mp3": "audio/mpeg"}


class YoutubeError(Exception):
    """A yt-dlp failure with a short message. `unavailable` marks videos that cannot be had at all."""

    def __init__(self, message: str, unavailable: bool = False) -> None:
        super().__init__(message)
        self.unavailable = unavailable


def command() -> list[str]:
    configured = os.environ.get("YTDLP")
    return shlex.split(configured, posix=os.name != "nt") if configured else [sys.executable, "-m", "yt_dlp"]


def watch_url(video_id: str) -> str:
    if not VIDEO_ID_RE.match(video_id):
        raise YoutubeError("videoId must be an 11-character YouTube id")
    return f"https://www.youtube.com/watch?v={video_id}"


def last_error(stderr: str) -> str:
    lines = [ln.strip() for ln in stderr.splitlines() if ln.strip()]
    errors = [ln for ln in lines if ln.startswith("ERROR")]
    return (errors or lines or [""])[-1][:300]


def run(args: list[str], timeout: int = TIMEOUT_S) -> str:
    try:
        res = subprocess.run([*command(), "--ignore-config", "--no-warnings", *args], capture_output=True,
                             text=True, encoding="utf-8", errors="replace", timeout=timeout,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except subprocess.TimeoutExpired:
        raise YoutubeError("yt-dlp took too long") from None
    except OSError as e:
        raise YoutubeError(f"could not start yt-dlp: {e}") from None
    if res.returncode != 0:
        message = last_error(res.stderr) or f"yt-dlp exited with {res.returncode}"
        unavailable = bool(re.search(r"unavailable|private|not exist|removed|terminated|confirm your age", message, re.I))
        raise YoutubeError(message, unavailable)
    return res.stdout


def info(video_id: str) -> dict:
    """yt-dlp's metadata for one video (title, duration, uploader, ...), without downloading it."""
    out = run(["--no-progress", "--no-playlist", "--skip-download", "-J", "--", watch_url(video_id)], timeout=60)
    try:
        data = json.loads(out)
    except ValueError:
        raise YoutubeError("yt-dlp returned something unreadable") from None
    keep = ("id", "title", "duration", "uploader", "channel", "live_status")
    return {k: data.get(k) for k in keep if data.get(k) is not None}


# Player clients to try when the default ones meet YouTube's bot check (YTDLP_FALLBACK_CLIENTS, comma
# separated; empty: no second try).
FALLBACK_CLIENTS = os.environ.get("YTDLP_FALLBACK_CLIENTS", "tv,android_vr,web_safari,mweb").strip()
BOT_CHECK_RE = re.compile(r"not a bot|sign in to confirm", re.I)


def audio(video_id: str, work_root: Path) -> tuple[bytes, str]:
    """The video's best audio stream as it is (no ffmpeg here) → (bytes, file extension)."""
    url = watch_url(video_id)
    work = work_root / f"yt-{uuid.uuid4().hex}"
    work.mkdir(parents=True)
    args = ["--no-progress", "--no-playlist", "-f", "bestaudio/best", "--max-filesize", "150M",
            "-o", str(work / "source.%(ext)s"), "--", url]
    try:
        try:
            run(args)
        except YoutubeError as e:
            if not FALLBACK_CLIENTS or not BOT_CHECK_RE.search(str(e)):
                raise
            run(["--extractor-args", f"youtube:player_client={FALLBACK_CLIENTS}", *args])
        files = [f for f in work.iterdir() if f.name.startswith("source.") and f.suffix not in (".part", ".ytdl")]
        if not files:
            raise YoutubeError("yt-dlp wrote no audio file")
        data = files[0].read_bytes()
        if not data or len(data) > MAX_AUDIO_BYTES:
            raise YoutubeError("the audio file is empty or too large")
        return data, files[0].suffix.lstrip(".").lower()
    finally:
        shutil.rmtree(work, ignore_errors=True)


def content_type(ext: str) -> str:
    return AUDIO_TYPES.get(ext, "application/octet-stream")
