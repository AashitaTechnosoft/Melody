# stem-split

A small HTTP service on the GPU box that splits a song into backing and vocals with Demucs
(`htdemucs`) and returns MP3s. Around that split it can:

- gate the vocal per duet part,
- split uploaded audio (catalog songs) and return the vocal's pitch track,
- convert the vocal to the user's own voice with [Seed-VC](https://github.com/Plachtaa/seed-vc)
  and remix it with the backing,
- render key and tempo variants of a stem with Rubber Band (through Spotify's `pedalboard`), so
  the studio's backing follows the singer's key and speed,
- look up and download YouTube audio for catalog songs (`youtube.py`), because YouTube blocks the
  API server's address and not the office line (PRIVATE TESTING ONLY: it breaks YouTube's terms
  and the songs' copyright).

The SongMate API talks to it through `apps/api/src/music/split.ts` (see `apps/api/README.md`,
"Music generation"). It runs on the same GPU box as the ACE-Step API server and reads generated
songs from it over localhost, so only the small MP3s cross the network. It needs no ffmpeg: MP3
encoding uses `lameenc` (ships with demucs), uploads are decoded with `soundfile` (WAV or FLAC,
which the API makes with ffmpeg on its own machine).

## API

| Request | Result |
| --- | --- |
| `POST /split` `{"acestep_path": "...", "gates": {"male": [...], "female": [...]} \| null}` | `{id, sampleRate, durationMs, splitMs, tracks: {full, instrumental, vocals[, male, female]}}`, where each track is a `/stems/<id>/<name>.mp3` URL |
| `POST /split-audio[?f0=1]` with a WAV or FLAC body (`Content-Type: audio/wav` or `audio/flac`, up to 160 MB) | The `/split` result without gates. With `f0=1` also `f0: {hopMs: 10, hz: [number \| null, ...]}`, the pitch of the separated vocals every 10 ms (`null` = unvoiced or silent), and `f0Ms`. 400 for audio it cannot read. |
| `POST /gate/<id>` `{"male": [...], "female": [...]}` | `{tracks: {male, female}}`: the cached vocals of split `<id>` gated per part. 404 once the split expired. |
| `POST /convert` multipart: `stemId`, `semitones`, `reference` (WAV file) | `{id, tracks: {vocals, full}, convertMs, semitones}`: the cached vocals of split `stemId` sung in the voice of `reference`, and remixed with its instrumental. 404 once the split expired, 503 while Seed-VC is not ready. |
| `POST /shift?semitones=<-12..12>&tempo=<0.5..2>` with an MP3 or WAV body | The track transposed by `semitones` and played at `tempo` × speed (pitch kept), as MP3. Header `X-Shift-Ms` gives the render time. 400 for bad parameters or an empty or unreadable body (limit 64 MB). |
| `GET /stems/<id>/<name>.mp3` | The track. It is kept for `SPLIT_KEEP_S` seconds (default 3600). |
| `GET /youtube/<videoId>/info` | yt-dlp's metadata for the video: `{id, title, duration, uploader, channel, live_status}`. 404 when the video is gone or private, 502 when yt-dlp fails (the message is yt-dlp's last error line), 400 for a bad id. |
| `GET /youtube/<videoId>/audio` | The video's best audio stream as downloaded (usually m4a or webm, up to 150 MB), with its extension in `X-Audio-Ext`. The API converts it to FLAC with its own ffmpeg. Same errors as `info`. |
| `GET /health` | `{status, model, device, sampleRate, seedvc: {ready, status}}`; `status` is `ready`, `starting` (loading, about 20 s; the first start downloads ~1.5 GB of weights) or `unavailable`. |

- `acestep_path` is the `path` query value of the ACE-Step result URL (`/v1/audio?path=...`).
- A gate is `{startMs, endMs, fadeInMs, fadeOutMs}`, the same shape as `computePartGates` in
  `apps/api/src/duet.ts`.
- Every split (`/split`, `/split-audio`, and `/convert`'s result) keeps its vocals and
  instrumental as 16-bit FLAC next to the MP3s, under the same id, so `/gate` and `/convert`
  work on any of them. Using an id restarts its `SPLIT_KEEP_S` clock.
- The pitch track is CREPE (`torchcrepe`, `full` model) on the separated vocals, 16 kHz,
  weighted-argmax decoding; a frame is voiced when its periodicity (median of 3) is at least
  `SPLIT_F0_VOICING` and it is louder than -60 dB, then the pitch is smoothed over 3 frames.
- `/convert`: `semitones` is an integer from -24 to 24. `0` means automatic: the melody moves
  by the whole octaves that bring the song's median vocal pitch closest to the reference
  voice's (a female song sung by a male voice goes down an octave), so it stays in key with
  the backing. Any other value moves the melody by exactly that much; its non-octave part
  (for example `+3`, or `+2` for `-10`) also transposes the instrumental with Rubber Band so
  `full` stays in tune. The reference is cut to its first 20 s. The converted vocal is
  silenced where the original does not sing (Seed-VC adds breath noise there) and matched
  to the original vocal's loudness before the mix; `full` is scaled down if it would clip.
- `/shift` is stateless and runs on the CPU. A 38 s stem takes about 1.5 s with the default
  engine. `tempo` is the playback speed, so `0.9` returns a track 1/0.9 times as long.

## Seed-VC worker

Seed-VC lives in its own folder and venv so its pinned dependencies (transformers, librosa,
descript-audio-codec, ...) never touch the Demucs venv. `seedvc_worker.py` (copied into the
Seed-VC checkout as `songmate_worker.py`) loads the singing model once
(`DiT_seed_v2_uvit_whisper_base_f0_44k_bigvgan_pruned_ft_ema_v2`: f0-conditioned, 44.1 kHz,
whisper-small content encoder, BigVGAN vocoder, RMVPE pitch, CAMPPlus speaker style) and serves
`POST /convert` on `127.0.0.1:8003`, one conversion at a time. It holds about 2.3 GB of VRAM.

`server.py` starts the worker itself (`<SEEDVC_DIR>\.venv\Scripts\python.exe songmate_worker.py`,
log in `<SEEDVC_DIR>\songmate-worker.log`) when nothing answers on `SEEDVC_URL`, checks it every
30 s and restarts it if it dies. A worker that is already running (for example one left over
from a previous server process) is reused, so after changing `songmate_worker.py` stop the
worker's python process too.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `SPLIT_HOST` | `0.0.0.0` | Address the service listens on |
| `SPLIT_PORT` | `8002` | Port the service listens on |
| `SPLIT_API_KEY` | – | Optional bearer key. Set the same value as `STEM_SPLIT_API_KEY` on the API. |
| `ACESTEP_URL` | `http://127.0.0.1:8001` | Where the service reads the ACE-Step output from |
| `ACESTEP_API_KEY` | – | Only if the ACE-Step server runs with a key |
| `SPLIT_MODEL` | `htdemucs` | Demucs model |
| `SPLIT_OVERLAP` | `0.25` | How much Demucs's windows overlap. `0.1` on a CPU-only server: a 2.5-minute song splits in 61 s instead of 79 s on 8 cores. |
| `SPLIT_MP3_KBPS` | `192` | MP3 bitrate |
| `SPLIT_OUT_DIR` | `./out` | Where the split tracks and cached stems are written |
| `SPLIT_KEEP_S` | `3600` | How long split tracks and cached stems are kept |
| `SPLIT_SHIFT_HQ` | `0` | `1` uses Rubber Band's slower, higher-quality engine for `/shift` and `/convert` |
| `SPLIT_F0_MODEL` | `full` | CREPE model for the pitch track (`full` or `tiny`) |
| `SPLIT_F0_VOICING` | `0.5` | CREPE periodicity a frame needs to count as voiced |
| `SEEDVC_URL` | `http://127.0.0.1:8003` | The Seed-VC worker |
| `SEEDVC_DIR` | `../seed-vc` | The Seed-VC checkout with its `.venv` and `songmate_worker.py` |
| `SEEDVC_AUTOSTART` | `1` | `0`: never start the worker, only use one that is running |
| `YTDLP` | this Python's `-m yt_dlp` | The yt-dlp command for `/youtube/...` |
| `YTDLP_TIMEOUT_S` | `300` | How long a download may take |
| `YTDLP_FALLBACK_CLIENTS` | `tv,android_vr,web_safari,mweb` | Player clients for a second try when YouTube answers with its bot check; empty: no second try |

The worker reads `SEEDVC_HOST` (`127.0.0.1`), `SEEDVC_PORT` (`8003`), `SEEDVC_STEPS` (`30`
diffusion steps), `SEEDVC_CFG` (`0.7`), `SEEDVC_FP16` (`1`) and `SEEDVC_REF_S` (`20`).

## Setup on the office PC (Windows, PowerShell)

Both services have their own venv, so ACE-Step's environment is left untouched. The torch
wheel comes from the uv cache that ACE-Step already filled.

```powershell
$env:UV_CACHE_DIR="D:\songmate-acestep\uv-cache"
Set-Location D:\songmate-acestep\demucs        # copy server.py here
uv venv --python C:\Users\PC\AppData\Local\Programs\Python\Python311\python.exe .venv
uv pip install --python .venv\Scripts\python.exe --index-strategy unsafe-best-match `
  --extra-index-url https://download.pytorch.org/whl/cu128 `
  "torch==2.7.1+cu128" "torchaudio==2.7.1+cu128" demucs==4.0.1 numpy pedalboard soundfile torchcrepe
# YouTube for catalog songs: yt-dlp in the same venv, and Deno, which yt-dlp needs for YouTube
uv pip install --python .venv\Scripts\python.exe -U "yt-dlp[default]"
winget install --id DenoLand.Deno

# Seed-VC, pinned, in its own folder and venv; copy seedvc_worker.py in as songmate_worker.py
git clone https://github.com/Plachtaa/seed-vc D:\songmate-acestep\seed-vc
Set-Location D:\songmate-acestep\seed-vc
git checkout 51383efd921027683c89e5348211d93ff12ac2a8
uv venv --python C:\Users\PC\AppData\Local\Programs\Python\Python311\python.exe .venv
uv pip install --python .venv\Scripts\python.exe --index-strategy unsafe-best-match `
  --extra-index-url https://download.pytorch.org/whl/cu128 `
  "torch==2.7.1+cu128" "torchaudio==2.7.1+cu128" "transformers==4.46.3" "huggingface-hub>=0.28.1,<1" `
  "librosa==0.10.2.post1" scipy "munch==4.0.0" einops "descript-audio-codec==1.0.0" soundfile pyyaml matplotlib "numpy<2.3"
```

The first start downloads the htdemucs weights (80 MB) into `TORCH_HOME`, and the worker's
first start downloads the Seed-VC, RMVPE, CAMPPlus, BigVGAN and whisper-small weights into
`D:\songmate-acestep\seed-vc\checkpoints` (the worker points `HF_HUB_CACHE` there).

### Running

Both services run as scheduled tasks (at startup, as user `PC`, restarted on failure), made
by `D:\songmate-acestep\register.ps1`:

- `SongMate ACE-Step` runs `start-acestep.ps1`: `.venv\Scripts\acestep-api.exe --host 0.0.0.0 --port 8001`
  in `D:\songmate-acestep\ACE-Step-1.5`, log `D:\songmate-acestep\logs\acestep.log`.
- `SongMate stem-split` runs `start-split.ps1`: `server.py` in `D:\songmate-acestep\demucs`
  with `TORCH_HOME` set, log `D:\songmate-acestep\logs\stem-split.log`. It starts the Seed-VC
  worker.

To deploy a new `server.py` and `youtube.py` (and, when it changed, `songmate_worker.py`):

```powershell
Stop-ScheduledTask -TaskName "SongMate stem-split"
# the venv launcher's child and the worker can outlive the task
Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
  Where-Object { $_.CommandLine -match 'server\.py|songmate_worker\.py' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Copy-Item server.py, youtube.py D:\songmate-acestep\demucs\
Copy-Item seedvc_worker.py D:\songmate-acestep\seed-vc\songmate_worker.py
Start-ScheduledTask -TaskName "SongMate stem-split"
```

YouTube changes often; when downloads start failing, update yt-dlp first (the `uv pip install
-U "yt-dlp[default]"` line above), then restart the task.

Both services listen on all interfaces without a key by default (the worker only on
localhost). Reach them over Tailscale only, or set `SPLIT_API_KEY` / `ACESTEP_API_KEY`.
