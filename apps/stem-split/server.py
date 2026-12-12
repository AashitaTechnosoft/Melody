"""
SongMate stem-split service: splits a song into backing + vocals with Demucs and returns MP3s,
optionally with the vocal gated per duet part, the vocal pitch track, or the vocal converted to
the user's own voice with Seed-VC.

Runs next to the ACE-Step API server on the GPU box (it reads ACE-Step's mix over localhost, so
the large WAV never crosses the network) and needs only the Python standard library plus torch,
torchaudio, demucs, numpy, lameenc (a demucs dependency, so no ffmpeg), pedalboard (MP3 decoding
and Rubber Band for /shift), soundfile (WAV/FLAC uploads and the stem cache) and torchcrepe
(vocal pitch). Seed-VC runs in its own venv as a localhost worker (seedvc_worker.py) that this
service starts and watches; see README.md.

    POST /split  {"acestep_path": "<path= value of an ACE-Step /v1/audio URL>",
                  "gates": {"male": [Gate...], "female": [Gate...]} | null}
                 Gate = {"startMs", "endMs", "fadeInMs", "fadeOutMs"} (see apps/api/src/duet.ts)
        → {"id", "sampleRate", "durationMs", "splitMs",
           "tracks": {"full", "instrumental", "vocals"[, "male", "female"]: "/stems/<id>/<name>.mp3"}}
    POST /split-audio[?f0=1]   body: a WAV or FLAC file (Content-Type audio/wav or audio/flac)
        → the /split result (no gates), plus with f0=1 "f0": {"hopMs": 10, "hz": [number|null...]},
          the pitch of the separated vocals (null where unvoiced), and "f0Ms".
          With four=1 also the tracks "drums", "bass" and "other" (the instrumental in 3 parts).
    POST /gate/<id>  {"male": [Gate...], "female": [Gate...]}
        → {"tracks": {"male", "female"}}, gated from the cached vocals of split <id> (404 once expired).
    POST /convert  multipart: stemId (a split id), semitones (int, 0 = automatic), reference (a WAV
                   of the user's voice, 5-30 s)
        → {"id", "tracks": {"vocals", "full"}, "convertMs", "semitones"}: the vocals of split
          <stemId> sung in the reference voice, remixed with its instrumental.
    GET  /stems/<id>/<name>.mp3   a track (kept for SPLIT_KEEP_S seconds, like the stem cache)
    POST /shift?semitones=<-12..12>&tempo=<0.5..2>   body: an MP3 (or WAV) track
        → the track transposed and/or time-stretched (Rubber Band via pedalboard) as MP3.
          tempo is the playback speed: 0.9 makes the track 10% slower (and longer).
    GET  /youtube/<videoId>/info    yt-dlp's metadata: {"id", "title", "duration", "uploader", ...}
    GET  /youtube/<videoId>/audio   the video's best audio stream as downloaded (m4a/webm/...), its
        extension in X-Audio-Ext. Both 404 for a video that is gone or private, 502 when yt-dlp fails.
        Catalog songs only (PRIVATE TESTING ONLY, see youtube.py): YouTube blocks the API server.
    GET  /health

Environment: SPLIT_HOST (0.0.0.0), SPLIT_PORT (8002), SPLIT_API_KEY (optional bearer key),
ACESTEP_URL (http://127.0.0.1:8001), ACESTEP_API_KEY, SPLIT_MODEL (htdemucs), SPLIT_OVERLAP (0.25; 0.1 on a CPU),
SPLIT_MP3_KBPS (192), SPLIT_OUT_DIR (./out), SPLIT_KEEP_S (3600),
SPLIT_SHIFT_HQ (0: Rubber Band's faster engine; 1: its finer one, about 3x slower),
SPLIT_F0_MODEL (full | tiny), SPLIT_F0_VOICING (0.5: CREPE periodicity below this is unvoiced),
SEEDVC_URL (http://127.0.0.1:8003), SEEDVC_DIR (../seed-vc: the Seed-VC checkout holding .venv
and songmate_worker.py), SEEDVC_AUTOSTART (1: start the worker when it is not running), YTDLP and YTDLP_TIMEOUT_S (see youtube.py).
"""

from __future__ import annotations

import email.parser
import email.policy
import io
import json
import math
import os
import re
import shutil
import struct
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import lameenc
import numpy as np
import soundfile as sf
import torch
import torchcrepe
from demucs.apply import apply_model
from demucs.pretrained import get_model
from julius import resample_frac
from pedalboard import time_stretch
from pedalboard.io import AudioFile

import youtube

HOST = os.environ.get("SPLIT_HOST", "0.0.0.0")
PORT = int(os.environ.get("SPLIT_PORT", "8002"))
API_KEY = os.environ.get("SPLIT_API_KEY") or None
ACESTEP_URL = os.environ.get("ACESTEP_URL", "http://127.0.0.1:8001").rstrip("/")
ACESTEP_API_KEY = os.environ.get("ACESTEP_API_KEY") or None
MODEL_NAME = os.environ.get("SPLIT_MODEL", "htdemucs")
# How much Demucs's windows overlap. 0.1 splits a song on a CPU about a quarter faster (61 s instead of
# 79 s for 2.5 minutes on 8 cores) and is what a CPU-only server should use.
OVERLAP = float(os.environ.get("SPLIT_OVERLAP", "0.25"))
MP3_KBPS = int(os.environ.get("SPLIT_MP3_KBPS", "192"))
OUT_DIR = Path(os.environ.get("SPLIT_OUT_DIR", Path(__file__).with_name("out")))
KEEP_S = int(os.environ.get("SPLIT_KEEP_S", "3600"))
SHIFT_HQ = os.environ.get("SPLIT_SHIFT_HQ", "0") == "1"
F0_MODEL = os.environ.get("SPLIT_F0_MODEL", "full")
F0_VOICING = float(os.environ.get("SPLIT_F0_VOICING", "0.5"))
SEEDVC_URL = os.environ.get("SEEDVC_URL", "http://127.0.0.1:8003").rstrip("/")
SEEDVC_DIR = Path(os.environ.get("SEEDVC_DIR", Path(__file__).resolve().parent.parent / "seed-vc"))
SEEDVC_AUTOSTART = os.environ.get("SEEDVC_AUTOSTART", "1") == "1"
MAX_BODY = 1 << 20
MAX_AUDIO_BODY = 64 << 20
MAX_SPLIT_AUDIO_BODY = 160 << 20  # a 5-minute 44.1 kHz stereo 16-bit WAV is ~53 MB
MAX_CONVERT_BODY = 32 << 20  # the reference WAV (30 s of 48 kHz stereo float is ~11 MB)

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
MODEL = get_model(MODEL_NAME)
MODEL.eval()
SR: int = MODEL.samplerate
MODEL_LOCK = threading.Lock()
ID_RE = re.compile(r"^[0-9a-f]{32}$")
NAME_RE = re.compile(r"^(full|instrumental|vocals|male|female|drums|bass|other)\.mp3$")
F0_HOP = 160  # 10 ms at CREPE's 16 kHz


# ---------- WAV ----------

def read_wav(data: bytes) -> tuple[np.ndarray, int]:
    """PCM 16/24/32-bit or float32/64 WAV (incl. WAVE_FORMAT_EXTENSIBLE) → (channels, samples) float32, rate."""
    if data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise ValueError("not a WAV file")
    pos, fmt, body = 12, None, None
    while pos + 8 <= len(data):
        cid, size = data[pos:pos + 4], struct.unpack("<I", data[pos + 4:pos + 8])[0]
        chunk = data[pos + 8:pos + 8 + size]
        if cid == b"fmt ":
            fmt = chunk
        elif cid == b"data":
            body = chunk
        pos += 8 + size + (size & 1)
    if fmt is None or body is None:
        raise ValueError("WAV without fmt/data chunk")
    tag, channels, rate = struct.unpack("<HHI", fmt[:8])
    bits = struct.unpack("<H", fmt[14:16])[0]
    if tag == 0xFFFE and len(fmt) >= 26:
        tag = struct.unpack("<H", fmt[24:26])[0]
    if tag == 3 and bits in (32, 64):
        x = np.frombuffer(body[: len(body) - len(body) % (bits // 8)], dtype="<f4" if bits == 32 else "<f8").astype(np.float32)
    elif tag == 1 and bits == 16:
        x = np.frombuffer(body[: len(body) - len(body) % 2], dtype="<i2").astype(np.float32) / 32768.0
    elif tag == 1 and bits == 24:
        b = np.frombuffer(body[: len(body) - len(body) % 3], dtype=np.uint8).reshape(-1, 3).astype(np.int32)
        v = b[:, 0] | (b[:, 1] << 8) | (b[:, 2] << 16)
        x = (np.where(v >= 1 << 23, v - (1 << 24), v)).astype(np.float32) / float(1 << 23)
    elif tag == 1 and bits == 32:
        x = np.frombuffer(body[: len(body) - len(body) % 4], dtype="<i4").astype(np.float32) / float(1 << 31)
    else:
        raise ValueError(f"unsupported WAV format tag={tag} bits={bits}")
    x = x[: len(x) - len(x) % channels].reshape(-1, channels).T
    return np.ascontiguousarray(x), rate


def read_audio(data: bytes) -> tuple[np.ndarray, int]:
    """WAV or FLAC (anything libsndfile reads) → (channels, samples) float32, rate."""
    x, rate = sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
    if not len(x):
        raise ValueError("the audio is empty")
    return np.ascontiguousarray(x.T), int(rate)


def to_stereo(x: np.ndarray) -> np.ndarray:
    if x.shape[0] == 2:
        return x
    if x.shape[0] == 1:
        return np.repeat(x, 2, axis=0)
    return x[:2]


def mp3(x: np.ndarray, rate: int = 0) -> bytes:
    """(2, n) float → MP3 bytes (rate defaults to the model's)."""
    pcm = (np.clip(x, -1.0, 1.0) * 32767.0).astype("<i2").T.tobytes()
    enc = lameenc.Encoder()
    enc.set_bit_rate(MP3_KBPS)
    enc.set_in_sample_rate(rate or SR)
    enc.set_channels(2)
    enc.set_quality(2)
    return bytes(enc.encode(pcm) + enc.flush())


# ---------- stem cache: <OUT_DIR>/<id>/{vocals,instrumental}.flac next to the MP3s ----------

def stem_dir(sid: str) -> Path | None:
    """The folder of a split whose stems are still cached; touching it restarts its keep time."""
    if not ID_RE.match(sid):
        return None
    folder = OUT_DIR / sid
    if not (folder / "vocals.flac").is_file():
        return None
    os.utime(folder)
    return folder


def load_stem(folder: Path, name: str) -> np.ndarray:
    x, _ = sf.read(folder / f"{name}.flac", dtype="float32", always_2d=True)
    return np.ascontiguousarray(x.T)


def store(tracks: dict[str, np.ndarray], cache: dict[str, np.ndarray]) -> tuple[str, dict]:
    """Writes `tracks` as MP3s and `cache` as FLAC stems into a new folder → (id, track URLs)."""
    sid = uuid.uuid4().hex
    folder = OUT_DIR / sid
    folder.mkdir(parents=True, exist_ok=True)
    for name, data in cache.items():
        sf.write(folder / f"{name}.flac", np.clip(data, -1.0, 1.0).T, SR, subtype="PCM_16")
    for name, data in tracks.items():
        (folder / f"{name}.mp3").write_bytes(mp3(data))
    return sid, {name: f"/stems/{sid}/{name}.mp3" for name in tracks}


# ---------- gating (mirrors gateGainAt in apps/api/src/duet.ts) ----------

def gate_gain(gates: list[dict], n: int) -> np.ndarray:
    g = np.zeros(n, dtype=np.float32)
    for gate in gates:
        s = max(0, int(round(float(gate["startMs"]) * SR / 1000)))
        e = min(n, int(round(float(gate["endMs"]) * SR / 1000)))
        if e <= s:
            continue
        g[s:e] = 1.0
        fi = min(e - s, int(round(float(gate.get("fadeInMs", 0)) * SR / 1000)))
        fo = min(e - s, int(round(float(gate.get("fadeOutMs", 0)) * SR / 1000)))
        if fi > 0:
            g[s:s + fi] = np.minimum(g[s:s + fi], np.arange(fi, dtype=np.float32) / fi)
        if fo > 0:
            g[e - fo:e] = np.minimum(g[e - fo:e], np.arange(fo, 0, -1, dtype=np.float32) / fo)
    return g


def gate(sid: str, gates: dict) -> dict | None:
    folder = stem_dir(sid)
    if folder is None:
        return None
    vocals = load_stem(folder, "vocals")
    tracks = {}
    for part in ("male", "female"):
        (folder / f"{part}.mp3").write_bytes(mp3(vocals * gate_gain(gates.get(part) or [], vocals.shape[1])[None]))
        tracks[part] = f"/stems/{sid}/{part}.mp3"
    return {"tracks": tracks}


# ---------- split ----------

def fetch_acestep(path: str) -> bytes:
    url = f"{ACESTEP_URL}/v1/audio?path={urllib.parse.quote(path, safe='')}"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {ACESTEP_API_KEY}"} if ACESTEP_API_KEY else {})
    with urllib.request.urlopen(req, timeout=120) as res:
        return res.read()


def separate(x: np.ndarray, rate: int) -> tuple[np.ndarray, np.ndarray, np.ndarray, dict[str, np.ndarray]]:
    """(channels, n) audio → full, instrumental, vocals as (2, n) at the model's rate, and the instrumental's parts."""
    wav = torch.from_numpy(to_stereo(x))
    if rate != SR:
        wav = resample_frac(wav, rate, SR)
    with MODEL_LOCK, torch.no_grad():
        ref = wav.mean(0)
        mean, std = ref.mean(), ref.std() + 1e-8
        sources = apply_model(MODEL, ((wav - mean) / std)[None], device=DEVICE, split=True, overlap=OVERLAP, progress=False)[0]
        sources = sources * std + mean
        if DEVICE == "cuda":
            torch.cuda.empty_cache()
    names = list(MODEL.sources)
    vocals = sources[names.index("vocals")].cpu().numpy()
    instrumental = sum(sources[i] for i, nm in enumerate(names) if nm != "vocals").cpu().numpy()
    parts = {nm: sources[i].cpu().numpy() for i, nm in enumerate(names) if nm != "vocals"}
    return wav.cpu().numpy(), instrumental, vocals, parts


def split(wav_bytes: bytes, gates: dict | None) -> dict:
    x, rate = read_wav(wav_bytes)
    full, instrumental, vocals, _ = separate(x, rate)
    tracks = {"full": full, "instrumental": instrumental, "vocals": vocals}
    if gates:
        n = vocals.shape[1]
        for part in ("male", "female"):
            tracks[part] = vocals * gate_gain(gates.get(part) or [], n)[None]
    sid, urls = store(tracks, {"vocals": vocals, "instrumental": instrumental})
    return {"id": sid, "sampleRate": SR, "durationMs": round(vocals.shape[1] * 1000 / SR), "tracks": urls}


def vocal_f0(vocals: np.ndarray) -> dict:
    """CREPE pitch of (2, n) vocals every 10 ms; None where unvoiced or silent."""
    with MODEL_LOCK, torch.no_grad():
        mono = torch.from_numpy(vocals.mean(0)).to(DEVICE)[None]
        x16 = resample_frac(mono, SR, 16000)
        pitch, periodicity = torchcrepe.predict(
            x16, 16000, hop_length=F0_HOP, fmin=50.0, fmax=1100.0, model=F0_MODEL,
            decoder=torchcrepe.decode.weighted_argmax, return_periodicity=True, batch_size=2048,
            device=DEVICE, pad=True,
        )
        periodicity = torchcrepe.filter.median(periodicity, 3)
        periodicity = torchcrepe.threshold.Silence(-60.0)(periodicity, x16, 16000, F0_HOP)
        pitch = torchcrepe.threshold.At(F0_VOICING)(pitch, periodicity)
        pitch = torchcrepe.filter.mean(pitch, 3)  # NaN-aware
        hz = pitch[0].cpu().numpy()
        if DEVICE == "cuda":
            torch.cuda.empty_cache()
    return {"hopMs": 10, "hz": [None if not math.isfinite(v) else round(float(v), 1) for v in hz]}


def split_audio(body: bytes, want_f0: bool, four: bool = False) -> dict:
    x, rate = read_audio(body)
    started = time.time()
    full, instrumental, vocals, parts = separate(x, rate)
    result: dict = {"sampleRate": SR, "durationMs": round(vocals.shape[1] * 1000 / SR)}
    result["splitMs"] = round((time.time() - started) * 1000)
    if want_f0:
        started = time.time()
        result["f0"] = vocal_f0(vocals)
        result["f0Ms"] = round((time.time() - started) * 1000)
    tracks = {"full": full, "instrumental": instrumental, "vocals": vocals}
    if four:
        tracks.update({nm: parts[nm] for nm in ("drums", "bass", "other")})
    sid, urls = store(tracks,
                      {"vocals": vocals, "instrumental": instrumental})
    return {"id": sid, **result, "tracks": urls}


# ---------- convert (Seed-VC worker) ----------

class SeedVC:
    """Starts the Seed-VC worker (its own venv) when it is not answering, and keeps it running."""

    def __init__(self) -> None:
        self.proc: subprocess.Popen | None = None
        self.status = "unavailable"
        self.started_at = 0.0

    def python(self) -> Path:
        return SEEDVC_DIR / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")

    def healthy(self) -> bool:
        try:
            with urllib.request.urlopen(f"{SEEDVC_URL}/health", timeout=3) as res:
                return res.status == 200
        except Exception:
            return False

    def check(self) -> str:
        if self.healthy():
            self.status = "ready"
        elif self.proc is not None and self.proc.poll() is None:
            self.status = "starting"
        elif SEEDVC_AUTOSTART and self.python().is_file() and (SEEDVC_DIR / "songmate_worker.py").is_file():
            if time.time() - self.started_at > 60:  # don't respawn a crashing worker in a tight loop
                log = open(SEEDVC_DIR / "songmate-worker.log", "ab")
                self.proc = subprocess.Popen(
                    [str(self.python()), "songmate_worker.py"], cwd=SEEDVC_DIR, stdout=log, stderr=subprocess.STDOUT,
                    env={**os.environ, "PYTHONUNBUFFERED": "1"},
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                self.started_at = time.time()
                print(f"{time.strftime('%H:%M:%S')} seed-vc worker started (pid {self.proc.pid})", flush=True)
            self.status = "starting"
        else:
            self.status = "unavailable"
        return self.status

    def watch(self) -> None:
        while True:
            time.sleep(30 if self.check() == "ready" else 5)

    def convert(self, source: Path, reference: Path, output: Path, semitones: int | None) -> dict:
        req = urllib.request.Request(
            f"{SEEDVC_URL}/convert", method="POST", headers={"Content-Type": "application/json"},
            data=json.dumps({"source": str(source), "reference": str(reference), "output": str(output),
                             "semitones": semitones}).encode(),
        )
        try:
            with urllib.request.urlopen(req, timeout=900) as res:
                return json.loads(res.read())
        except urllib.error.HTTPError as e:
            raise RuntimeError(json.loads(e.read() or b"{}").get("error") or f"Seed-VC worker HTTP {e.code}") from None


SEEDVC = SeedVC()


def frame_db(x: np.ndarray, frame: int) -> np.ndarray:
    n = len(x) // frame
    rms = np.sqrt(np.mean(x[: n * frame].reshape(n, frame) ** 2, axis=1) + 1e-12)
    return 20 * np.log10(rms)


def voice_mask(src: np.ndarray, frame: int = 1024) -> np.ndarray:
    """Per-sample 0..1: where the source vocal sings (with 0.2 s margins and 50 ms ramps)."""
    db = frame_db(src, frame)
    if not len(db):
        return np.ones(len(src), dtype=np.float32)
    active = (db > max(db.max() - 45, -60)).astype(np.float32)
    pad = int(0.2 * SR / frame)
    active = np.convolve(active, np.ones(2 * pad + 1), mode="same") > 0
    g = np.repeat(active.astype(np.float32), frame)
    g = np.pad(g, (0, len(src) - len(g)), mode="edge")
    ramp = int(0.05 * SR)  # moving average via cumulative sums (np.convolve would be O(n * ramp))
    c = np.concatenate([[0.0], np.cumsum(np.pad(g, (ramp // 2, ramp - ramp // 2), mode="edge"), dtype=np.float64)])
    return ((c[ramp:ramp + len(g)] - c[: len(g)]) / ramp).astype(np.float32)


def convert(stem_id: str, semitones: int, reference: bytes) -> dict | None:
    folder = stem_dir(stem_id)
    if folder is None:
        return None
    ref, rate = read_audio(reference)
    if not 3 <= ref.shape[1] / rate <= 60:
        raise ValueError("the reference must be 5-30 s of the user's voice")
    started = time.time()
    work = OUT_DIR / f"tmp-{uuid.uuid4().hex}"
    work.mkdir(parents=True)
    try:
        sf.write(work / "reference.wav", ref.T, rate, subtype="FLOAT")
        info = SEEDVC.convert(folder / "vocals.flac", work / "reference.wav", work / "converted.wav", semitones or None)
        y, _ = sf.read(work / "converted.wav", dtype="float32")
    finally:
        shutil.rmtree(work, ignore_errors=True)

    vocals = load_stem(folder, "vocals")
    instrumental = load_stem(folder, "instrumental")
    src = vocals.mean(0)
    y = y[: len(src)] if len(y) >= len(src) else np.pad(y, (0, len(src) - len(y)))
    mask = voice_mask(src)
    y = y * mask  # Seed-VC breathes noise into silences; keep only where the original sings
    sung = mask > 0.5
    if sung.any():
        gain = math.sqrt(float(np.mean(src[sung] ** 2)) / max(float(np.mean(y[sung] ** 2)), 1e-12))
        y = y * min(4.0, max(0.25, gain))
    applied = int(info.get("semitones", semitones))
    key = applied % 12 - (12 if applied % 12 > 6 else 0)  # the non-octave part moves the backing too
    if key:
        instrumental = to_stereo(np.asarray(time_stretch(instrumental, SR, stretch_factor=1.0,
                                                         pitch_shift_in_semitones=key, high_quality=SHIFT_HQ),
                                            dtype=np.float32))
        instrumental = instrumental[:, : len(src)] if instrumental.shape[1] >= len(src) else \
            np.pad(instrumental, ((0, 0), (0, len(src) - instrumental.shape[1])))
    voice = np.stack([y, y]).astype(np.float32)
    full = instrumental + voice
    peak = float(np.abs(full).max())
    if peak > 0.98:
        full *= 0.98 / peak
    sid, urls = store({"vocals": voice, "full": full}, {"vocals": voice, "instrumental": instrumental})
    return {"id": sid, "tracks": urls, "convertMs": round((time.time() - started) * 1000), "semitones": applied,
            "workerMs": info.get("convertMs")}


def parse_multipart(ctype: str, body: bytes) -> dict[str, bytes]:
    msg = email.parser.BytesParser(policy=email.policy.HTTP).parsebytes(
        b"Content-Type: " + ctype.encode("latin-1") + b"\r\n\r\n" + body)
    if not msg.is_multipart():
        raise ValueError("expected multipart/form-data")
    fields = {}
    for part in msg.iter_parts():
        name = part.get_param("name", header="content-disposition")
        if name:
            fields[name] = part.get_payload(decode=True) or b""
    return fields


# ---------- shift ----------

def shift(audio: bytes, semitones: float, tempo: float) -> bytes:
    """Transposes by `semitones` and plays at `tempo` × speed (pitch kept), as stereo MP3."""
    with AudioFile(io.BytesIO(audio)) as f:
        rate = int(f.samplerate)
        x = f.read(f.frames)
    x = to_stereo(np.asarray(x, dtype=np.float32))
    if semitones or tempo != 1:
        x = time_stretch(x, rate, stretch_factor=tempo, pitch_shift_in_semitones=semitones, high_quality=SHIFT_HQ)
    return mp3(np.asarray(x, dtype=np.float32), rate)


def shift_params(query: str) -> tuple[float, float]:
    q = urllib.parse.parse_qs(query)
    semitones = float(q.get("semitones", ["0"])[0])
    tempo = float(q.get("tempo", ["1"])[0])
    if not (math.isfinite(semitones) and -12 <= semitones <= 12):
        raise ValueError("semitones must be between -12 and 12")
    if not (math.isfinite(tempo) and 0.5 <= tempo <= 2):
        raise ValueError("tempo must be between 0.5 and 2")
    return semitones, tempo


def cleanup() -> None:
    if not OUT_DIR.exists():
        return
    cutoff = time.time() - KEEP_S
    for d in OUT_DIR.iterdir():
        if d.is_dir() and d.stat().st_mtime < cutoff:
            shutil.rmtree(d, ignore_errors=True)


# ---------- HTTP ----------

class Handler(BaseHTTPRequestHandler):
    server_version = "SongMateSplit/1"

    def _send(self, status: int, body: bytes, ctype: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status: int, obj: dict) -> None:
        self._send(status, json.dumps(obj).encode(), "application/json")

    def _authorized(self) -> bool:
        if not API_KEY or self.headers.get("Authorization") == f"Bearer {API_KEY}":
            return True
        self._json(401, {"error": "unauthorized"})
        return False

    def _body(self, limit: int, what: str) -> bytes | None:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > limit:
            self._json(413 if length > limit else 400, {"error": f"expected {what} (up to {limit >> 20} MB)"})
            return None
        return self.rfile.read(length)

    def do_GET(self) -> None:  # noqa: N802
        path = urllib.parse.urlparse(self.path).path
        if path == "/health":
            return self._json(200, {"status": "ok", "model": MODEL_NAME, "device": DEVICE, "sampleRate": SR,
                                    "four": {"drums", "bass", "other"} <= set(MODEL.sources),
                                    "seedvc": {"ready": SEEDVC.status == "ready", "status": SEEDVC.status}})
        if not self._authorized():
            return
        parts = path.strip("/").split("/")
        if len(parts) == 3 and parts[0] == "youtube" and parts[2] in ("info", "audio"):
            return self._youtube(parts[1], parts[2])
        if len(parts) == 3 and parts[0] == "stems" and ID_RE.match(parts[1]) and NAME_RE.match(parts[2]):
            f = OUT_DIR / parts[1] / parts[2]
            if f.is_file():
                return self._send(200, f.read_bytes(), "audio/mpeg")
        self._json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        url = urllib.parse.urlparse(self.path)
        if url.path == "/shift":
            return self._shift(url.query)
        if url.path == "/split-audio":
            return self._split_audio(url.query)
        if url.path.startswith("/gate/"):
            return self._gate(url.path[len("/gate/"):])
        if url.path == "/convert":
            return self._convert()
        if url.path != "/split":
            return self._json(404, {"error": "not found"})
        if not self._authorized():
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY:
                return self._json(400, {"error": "expected a JSON body"})
            req = json.loads(self.rfile.read(length))
            src = req.get("acestep_path")
            if not isinstance(src, str) or not src:
                return self._json(400, {"error": "acestep_path is required"})
            gates = req.get("gates")
            if gates is not None and not isinstance(gates, dict):
                return self._json(400, {"error": "gates must be an object"})
            cleanup()
            started = time.time()
            result = split(fetch_acestep(src), gates)
            result["splitMs"] = round((time.time() - started) * 1000)
            self._json(200, result)
        except Exception as e:  # report, keep serving
            self._json(500, {"error": f"{type(e).__name__}: {e}"})

    def _split_audio(self, query: str) -> None:
        if not self._authorized():
            return
        body = self._body(MAX_SPLIT_AUDIO_BODY, "a WAV or FLAC body")
        if body is None:
            return
        params = urllib.parse.parse_qs(query)
        want_f0, four = (params.get(k, ["0"])[0] in ("1", "true") for k in ("f0", "four"))
        try:
            cleanup()
            self._json(200, split_audio(body, want_f0, four))
        except (ValueError, sf.LibsndfileError) as e:
            self._json(400, {"error": f"unreadable audio: {e}"})
        except Exception as e:  # report, keep serving
            self._json(500, {"error": f"{type(e).__name__}: {e}"})

    def _gate(self, sid: str) -> None:
        if not self._authorized():
            return
        body = self._body(MAX_BODY, "a JSON body")
        if body is None:
            return
        try:
            gates = json.loads(body)
            if not isinstance(gates, dict) or not all(isinstance(gates.get(p, []), list) for p in ("male", "female")):
                return self._json(400, {"error": "expected {male: [Gate...], female: [Gate...]}"})
            result = gate(sid, gates)
            if result is None:
                return self._json(404, {"error": "split not found or expired"})
            self._json(200, result)
        except (ValueError, KeyError, TypeError) as e:
            self._json(400, {"error": f"bad gates: {e}"})
        except Exception as e:  # report, keep serving
            self._json(500, {"error": f"{type(e).__name__}: {e}"})

    def _convert(self) -> None:
        if not self._authorized():
            return
        body = self._body(MAX_CONVERT_BODY, "a multipart body")
        if body is None:
            return
        try:
            fields = parse_multipart(self.headers.get("Content-Type", ""), body)
            stem_id = fields.get("stemId", b"").decode().strip()
            semitones = int(fields.get("semitones", b"0").decode().strip() or 0)
            reference = fields.get("reference")
            if not stem_id or not reference:
                return self._json(400, {"error": "stemId and reference are required"})
            if not -24 <= semitones <= 24:
                return self._json(400, {"error": "semitones must be between -24 and 24"})
        except (ValueError, UnicodeDecodeError) as e:
            return self._json(400, {"error": str(e)})
        if SEEDVC.status != "ready" and SEEDVC.check() != "ready":
            return self._json(503, {"error": f"Seed-VC is {SEEDVC.status}"})
        try:
            cleanup()
            result = convert(stem_id, semitones, reference)
            if result is None:
                return self._json(404, {"error": "split not found or expired"})
            self._json(200, result)
        except (ValueError, sf.LibsndfileError) as e:
            self._json(400, {"error": f"bad reference: {e}"})
        except Exception as e:  # report, keep serving
            self._json(500, {"error": f"{type(e).__name__}: {e}"})

    def _youtube(self, video_id: str, what: str) -> None:
        if not youtube.VIDEO_ID_RE.match(video_id):
            return self._json(400, {"error": "not a YouTube video id"})
        try:
            if what == "info":
                return self._json(200, youtube.info(video_id))
            cleanup()
            data, ext = youtube.audio(video_id, OUT_DIR)
            self.send_response(200)
            self.send_header("Content-Type", youtube.content_type(ext))
            self.send_header("Content-Length", str(len(data)))
            self.send_header("X-Audio-Ext", ext)
            self.end_headers()
            self.wfile.write(data)
        except youtube.YoutubeError as e:
            self._json(404 if e.unavailable else 502, {"error": str(e)})
        except Exception as e:  # report, keep serving
            self._json(500, {"error": f"{type(e).__name__}: {e}"})

    def _shift(self, query: str) -> None:
        if not self._authorized():
            return
        try:
            semitones, tempo = shift_params(query)
        except ValueError as e:
            return self._json(400, {"error": str(e)})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_AUDIO_BODY:
            return self._json(400, {"error": "expected an audio body (up to 64 MB)"})
        try:
            started = time.time()
            out = shift(self.rfile.read(length), semitones, tempo)
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Content-Length", str(len(out)))
            self.send_header("X-Shift-Ms", str(round((time.time() - started) * 1000)))
            self.end_headers()
            self.wfile.write(out)
        except Exception as e:  # undecodable input etc.; keep serving
            self._json(500, {"error": f"{type(e).__name__}: {e}"})

    def log_message(self, fmt: str, *args) -> None:
        print(f"{time.strftime('%H:%M:%S')} {self.address_string()} {fmt % args}", flush=True)


if __name__ == "__main__":
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    print(f"stem-split: {MODEL_NAME} on {DEVICE}, {SR} Hz, http://{HOST}:{PORT} (ACE-Step {ACESTEP_URL}, "
          f"Seed-VC {SEEDVC_URL})", flush=True)
    SEEDVC.check()
    threading.Thread(target=SEEDVC.watch, daemon=True).start()
    # CREPE loads its weights and warms CUDA on first use (about 20 s); do that now, not in a request
    threading.Thread(target=vocal_f0, args=(np.zeros((2, SR * 2), dtype=np.float32),), daemon=True).start()
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
