# Style LoRAs: training

One ACE-Step 1.5 LoRA per style family (rock, punjabi, romantic, dance, classical). SongMate loads the
family's LoRA for each song by genre (`apps/api/src/music/style-lora.ts`, `ACESTEP_STYLE_LORAS`).
The aim is for a generated song to sound like real songs of its style: a Punjabi rock song should
come out as rock, not as a slow ballad.

## Input

`music-style-data/` (kept outside the repo):
- `manifest.jsonl`: one line per song with `id`, `file` (e.g. `raw/rock/<id>.flac`), `family`, `genre`
  (a SongMate genre id), `language`, `vocal`, `era`, `bpm` and `key`.
- `raw/<family>/<id>.flac`.
- `tools/`: the search, download and analysis scripts that build them.

## On the GPU PC (`ssh crm`, RTX 5060 Ti 16 GB)

Layout under `D:\songmate-style`:

| path | what |
|---|---|
| `data\manifest.jsonl`, `data\raw\<family>\` | copy of the dataset (`scp -r`) |
| `train\` | this folder |
| `prep-venv\` | Python 3.11 with torch 2.7.1+cu128, demucs, faster-whisper, soundfile, scipy (made with uv) |
| `datasets\<family>\dataset.json`, `audio\` | prepare_dataset.py output; `datasets\_transcripts\` caches Whisper |
| `tensors\<family>\`, `output\<family>\` | the trainer's preprocessed tensors and LoRA checkpoints |
| `logs\` | prep.log, train-job.log, train-<family>-out.log |
| `job.ps1` (scripts in `gpu\`) | what the on-demand scheduled task **SongMate style-job** runs (copy job-prep.ps1 or job-train.ps1 over it) |

Run the jobs through the scheduled task: a process started from an ssh session dies when the session
closes. Both jobs stop the live ACE-Step API first, because the 16 GB card can't hold it and training at
the same time. **Song creation is down while they run.** Restart it afterwards with
`Start-ScheduledTask "SongMate ACE-Step"`.

1. Lyrics and clips (Whisper on Demucs vocals, cached per song):
   ```
   Set-Content D:\songmate-style\families.txt punjabi,romantic,dance,classical
   Set-Content D:\songmate-style\prep-args.txt "--whisper-model large-v3-turbo --beam-size 1"
   Copy-Item -Force D:\songmate-style\job-prep.ps1 D:\songmate-style\job.ps1
   Start-ScheduledTask "SongMate style-job"
   ```
   large-v3 with beam 5 took about 40 s a song.
2. Training (preprocessing and then the LoRA, per family, using the ACE-Step venv):
   ```
   Set-Content D:\songmate-style\train-families.txt "rock`npunjabi`nromantic`ndance`nclassical"
   Set-Content D:\songmate-style\train-args.txt ""          # or e.g. "--epochs 1 --output-suffix -test"
   Copy-Item -Force D:\songmate-style\job-train.ps1 D:\songmate-style\job.ps1
   Start-ScheduledTask "SongMate style-job"
   ```
   `train_family.py --dry-run` prints the exact trainer commands. Hyperparameters are in
   `configs/<family>.json`. With `"epochs": null`, the epoch count comes from `target_sample_passes`.
3. Serve: copy or point at `output\<family>\final`, then set `ACESTEP_STYLE_LORAS` in
   `/etc/sites/melody.env` on the melody server and restart melody-api. Re-measure with
   `apps/style-lora/eval`.

## Tests

```
uv run --no-project --with pytest --with numpy --with soundfile --with scipy python -m pytest -q tests
```
`tests/test_prepare_dataset.py` checks that the caption tables match `apps/api/src/music/acestep.ts`.
