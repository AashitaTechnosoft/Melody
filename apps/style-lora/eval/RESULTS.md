# Does a generated song sound like its style? Baseline and variants

Measured 2026-12-05 on the live ACE-Step 1.5 server (acestep-v15-turbo, 60 s songs, WAV). There were 29
renders, run one at a time, with no errors. Every render was scored with `style_eval.py` (librosa + CLAP
`laion/clap-htsat-unfused`).

## How to read the numbers

- **bpm asked / measured.** The measured tempo comes from librosa beat tracking. *folded* is whichever of
  measured, half or double is closest to the bpm asked, and *err* is how far it is from that bpm. A slow
  song is often counted at double time (72 shows up as 148), so the folded value is the one to read.
  *tempogram peaks* are the three strongest periodicities. "(asked seen)" means the asked bpm, or its half
  or double, is one of them.
- **Energy.** *RMS dB* is the mean loudness of the non-silent frames. *centroid* is brightness. *onsets/s*
  is how dense the rhythm is. *perc. share* is the share of energy in the percussive part after a
  harmonic/percussive split.
- **CLAP energy** is cos("fast, loud, high-energy music") minus cos("slow, calm, soft music"). Above 0 the
  song sounds energetic, below 0 it sounds slow.
- **CLAP top (p)** is the winning family out of six labels, with softmax probability at temperature 100.
  The six labels are rock, bhangra, ballad, dance, ghazal/devotional and soft acoustic. The probability
  saturates near 1, so the **margin** column is the one to compare: the cosine of the expected label minus
  the best other label. Above 0 the song is heard as its own style, and a bigger number means more so.
- **vocal share** is the share of 10 s windows that CLAP hears as sung rather than instrumental. It is
  rough.
- Seeds: every variant used seed 1234. `*_s2` reruns the same request with seed 777, so each key cell
  has n = 2.

## Variants

| variant | request |
|---|---|
| a_romantic / a_energetic | Today's request, built by the real `text2musicParams()` (via `test_songs.ts`) with mood romantic or energetic, tempo medium = **96 bpm** |
| a_s2 | Today's request in the song's natural mood (ballad: romantic, others: energetic), seed 777 |
| b_bpm | Natural mood, bpm set to the genre-typical tempo: rock 140, ballad 72, bhangra 160, dance 124 |
| c_caption | b_bpm plus a stronger caption with energy and vocal-delivery words (see `generate.py` STRONG_CAPTION) |
| d_think / d_think_cot | c_caption plus `thinking: true` (the 5Hz LM writes the audio codes), and plus `use_cot_caption: true` |
| e_steps16 / e_sde | c_caption plus `inference_steps: 16`, or `infer_method: "sde"` |

## Results: generated songs

| song | variant | bpm asked | measured (beat track) | folded / err | tempogram peaks (asked seen) | RMS dB | centroid Hz | onsets/s | perc. share | vocal share | CLAP energy | CLAP top (p) | expected p / margin |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| punjabi-rock | a_romantic | 96 | 126 | 126 / +31% | 64, 191, 126 (yes) | -18.1 | 2454 | 3.53 | 0.26 | 0.50 | +0.225 | rock (1.00) | 1.00 / +0.086 |
| punjabi-rock | a_energetic | 96 | 126 | 126 / +31% | 126, 64, 191 (yes) | -18.8 | 2519 | 3.48 | 0.28 | 0.50 | +0.241 | rock (0.99) | 0.99 / +0.051 |
| punjabi-rock | a_s2 | 96 | 94 | 94 / -2% | 94, 191, 63 (yes) | -20.3 | 2514 | 3.18 | 0.30 | 0.50 | +0.205 | rock (1.00) | 1.00 / +0.116 |
| punjabi-rock | b_bpm | 140 | 140 | 140 / -0% | 140, 70, 94 (yes) | -18.1 | 2532 | 3.30 | 0.26 | 0.67 | +0.218 | rock (1.00) | 1.00 / +0.061 |
| punjabi-rock | c_caption | 140 | 140 | 140 / -0% | 140, 70, 94 (yes) | -17.0 | 2670 | 3.38 | 0.26 | 0.67 | +0.253 | rock (1.00) | 1.00 / +0.080 |
| punjabi-rock | c_caption_s2 | 140 | 140 | 140 / -0% | 140, 70, 94 (yes) | -17.9 | 2451 | 2.95 | 0.23 | 0.67 | +0.259 | rock (1.00) | 1.00 / +0.121 |
| punjabi-rock | d_think | 140 | 140 | 140 / -0% | 140, 94, 70 (yes) | -17.9 | 2799 | 2.73 | 0.23 | 0.50 | +0.282 | rock (1.00) | 1.00 / +0.108 |
| punjabi-rock | d_think_cot | 140 | 140 | 140 / -0% | 140, 70, 94 (yes) | -17.5 | 2892 | 4.17 | 0.18 | 0.50 | +0.256 | rock (1.00) | 1.00 / +0.067 |
| punjabi-rock | e_steps16 | 140 | 140 | 140 / -0% | 140, 70, 94 (yes) | -17.0 | 2670 | 3.38 | 0.26 | 0.67 | +0.253 | rock (1.00) | 1.00 / +0.080 |
| punjabi-rock | e_sde | 140 | 140 | 140 / -0% | 140, 70, 94 (yes) | -20.1 | 2763 | 3.70 | 0.43 | 0.67 | +0.194 | rock (0.74) | 0.74 / +0.011 |
| hindi-ballad | a_romantic | 96 | 96 | 96 / -0% | 96, 191, 64 (yes) | -20.5 | 1805 | 2.75 | 0.32 | 0.83 | -0.015 | dance (0.99) | 0.01 / -0.052 |
| hindi-ballad | a_energetic | 96 | 96 | 96 / -0% | 96, 191, 64 (yes) | -20.0 | 1959 | 3.08 | 0.37 | 0.83 | +0.009 | dance (1.00) | 0.00 / -0.088 |
| hindi-ballad | a_s2 | 96 | 94 | 94 / -2% | 94, 191, 62 (yes) | -21.4 | 1665 | 2.05 | 0.14 | 0.67 | -0.102 | ballad (0.92) | 0.92 / +0.025 |
| hindi-ballad | b_bpm | 72 | 148 | 74 (half) / +2% | 148, 73, 106 (yes) | -20.9 | 1446 | 1.88 | 0.08 | 0.67 | -0.157 | ballad (0.56) | 0.56 / +0.003 |
| hindi-ballad | c_caption | 72 | 148 | 74 (half) / +2% | 148, 73, 108 (yes) | -21.5 | 1380 | 1.45 | 0.06 | 0.83 | -0.171 | ballad (0.69) | 0.69 / +0.008 |
| hindi-ballad | c_caption_s2 | 72 | 148 | 74 (half) / +2% | 74, 148, 106 (yes) | -22.5 | 1487 | 1.58 | 0.06 | 0.83 | -0.145 | ballad (0.92) | 0.92 / +0.025 |
| bhangra | a_romantic | 96 | 96 | 96 / -0% | 191, 96, 64 (yes) | -21.4 | 2480 | 4.62 | 0.38 | 0.83 | +0.152 | bhangra (0.99) | 0.99 / +0.044 |
| bhangra | a_energetic | 96 | 96 | 96 / -0% | 191, 96, 64 (yes) | -21.1 | 2551 | 4.53 | 0.42 | 0.83 | +0.140 | bhangra (0.99) | 0.99 / +0.053 |
| bhangra | a_s2 | 96 | 96 | 96 / -0% | 191, 96, 63 (yes) | -19.4 | 2513 | 4.53 | 0.45 | 0.83 | +0.180 | bhangra (0.91) | 0.91 / +0.023 |
| bhangra | b_bpm | 160 | 162 | 162 / +1% | 81, 162, 54 (yes) | -20.1 | 2397 | 3.73 | 0.44 | 0.83 | +0.140 | bhangra (0.98) | 0.98 / +0.041 |
| bhangra | c_caption | 160 | 162 | 162 / +1% | 162, 80, 53 (yes) | -20.4 | 2628 | 3.67 | 0.56 | 0.83 | +0.158 | bhangra (0.95) | 0.95 / +0.030 |
| bhangra | c_caption_s2 | 160 | 162 | 162 / +1% | 162, 80, 53 (yes) | -17.9 | 2595 | 4.98 | 0.37 | 0.83 | +0.219 | bhangra (0.70) | 0.70 / +0.008 |
| bhangra | d_think | 160 | 162 | 162 / +1% | 162, 82, 54 (yes) | -20.0 | 2769 | 4.93 | 0.39 | 0.50 | +0.228 | dance (0.82) | 0.16 / -0.016 |
| bollywood-dance | a_romantic | 96 | 96 | 96 / -0% | 96, 191, 64 (yes) | -21.0 | 2529 | 3.83 | 0.37 | 0.67 | +0.149 | dance (0.56) | 0.56 / +0.003 |
| bollywood-dance | a_energetic | 96 | 96 | 96 / -0% | 96, 191, 64 (yes) | -20.8 | 2555 | 3.75 | 0.35 | 0.50 | +0.158 | dance (0.66) | 0.66 / +0.007 |
| bollywood-dance | a_s2 | 96 | 96 | 96 / -0% | 191, 96, 129 (yes) | -18.7 | 2334 | 3.45 | 0.40 | 0.67 | +0.165 | dance (0.98) | 0.98 / +0.038 |
| bollywood-dance | b_bpm | 124 | 123 | 123 / -1% | 62, 123, 246 (yes) | -20.4 | 2654 | 3.37 | 0.43 | 0.50 | +0.193 | dance (0.97) | 0.97 / +0.037 |
| bollywood-dance | c_caption | 124 | 123 | 123 / -1% | 62, 246, 167 (yes) | -18.6 | 2748 | 3.97 | 0.32 | 0.83 | +0.183 | dance (1.00) | 1.00 / +0.137 |
| bollywood-dance | c_caption_s2 | 124 | 123 | 123 / -1% | 123, 246, 62 (yes) | -19.3 | 2640 | 3.72 | 0.34 | 0.67 | +0.180 | dance (1.00) | 1.00 / +0.135 |

### Seed-averaged summary (a and c: 2 seeds; b: 1 seed)

| song | variant | CLAP margin | expected p | CLAP energy | perc. share | onsets/s | RMS dB | top labels |
|---|---|---|---|---|---|---|---|---|
| punjabi-rock | a today (96) | +0.083 | 1.00 | +0.223 | 0.29 | 3.33 | -19.6 | rock, rock |
| punjabi-rock | b bpm 140 | +0.061 | 1.00 | +0.218 | 0.26 | 3.30 | -18.1 | rock |
| punjabi-rock | **c bpm + caption** | **+0.101** | 1.00 | **+0.256** | 0.24 | 3.17 | **-17.4** | rock, rock |
| hindi-ballad | a today (96) | -0.014 | 0.46 | -0.059 | 0.23 | 2.40 | -20.9 | **dance**, ballad |
| hindi-ballad | b bpm 72 | +0.003 | 0.56 | -0.157 | 0.08 | 1.88 | -20.9 | ballad |
| hindi-ballad | **c bpm + caption** | **+0.017** | **0.81** | **-0.158** | **0.06** | 1.52 | -22.0 | ballad, ballad |
| bhangra | **a today (96)** | +0.038 | 0.95 | +0.160 | 0.43 | 4.53 | -20.2 | bhangra, bhangra |
| bhangra | **b bpm 160** | **+0.041** | 0.98 | +0.140 | 0.44 | 3.73 | -20.1 | bhangra |
| bhangra | c bpm + caption | +0.019 | 0.82 | +0.189 | 0.46 | 4.33 | -19.1 | bhangra, bhangra |
| bollywood-dance | a today (96) | +0.023 | 0.82 | +0.161 | 0.38 | 3.60 | -19.8 | dance, dance |
| bollywood-dance | b bpm 124 | +0.037 | 0.97 | +0.193 | 0.43 | 3.37 | -20.4 | dance |
| bollywood-dance | **c bpm + caption** | **+0.136** | **1.00** | +0.182 | 0.33 | 3.85 | -19.0 | dance, dance |

## Real reference songs

When this was written, `music-style-data/manifest.jsonl` held only 6 songs, all from the rock family
(Junoon and Rabbi Shergill, mostly sufi rock). For each, the 60 s starting 45 s in was scored:

| family | n | median bpm (range) | RMS dB | centroid Hz | onsets/s | perc. share | vocal share | CLAP energy | CLAP top = family | median expected p / margin |
|---|---|---|---|---|---|---|---|---|---|---|
| rock | 5 | 103 (88-115) | -13.6 | 2459 | 5.22 | 0.21 | 0.83 | +0.220 | 3/5 | 0.70 / +0.008 |

To rerun once the other families have downloaded:
`style_eval.py --manifest .../music-style-data/manifest.jsonl --per-family 5 --offset 45 --max-seconds 60 --out real.jsonl`,
then `table.py generated.jsonl --real real.jsonl`.

## Conclusions

1. **The model follows the bpm we send.** In 27 of 29 renders the measured tempo, folded to the nearest
   octave, is within 2 % of the bpm asked. The asked tempo is always one of the three strongest
   periodicities. The 72 bpm ballads are counted at double time (148), as slow songs usually are. The
   two exceptions are Punjabi rock at 96 with seed 1234: the beat tracker reads 126 there, but 191
   (2 × 96) is a strong periodicity, so the feel is ambiguous rather than the bpm being ignored. With
   seed 777 the same request measures 94. **So the "slow" Punjabi rock is the 96 bpm we send (mood tempo
   "medium"), played faithfully.** The tempo has to come from the genre, not the mood.
2. **Punjabi rock.** Every variant sounds like rock to CLAP, the baseline included (p ≈ 1, high energy).
   Timbre is not the problem; tempo is. **c (140 bpm plus the strong caption) is the best**: the highest
   margin (+0.101 vs +0.083), the most energy (+0.256 vs +0.223) and about 2 dB louder. The bpm change
   alone (b) did not raise the CLAP scores. The real rock references sit at 88-115 bpm with denser
   onsets (5.2/s vs 3.0-3.5/s), which suggests that around 120-130 bpm plus a driving caption may be
   enough, and that 140 is not required.
3. **Hindi romantic ballad: today's request is the worst case measured.** At 96 bpm, seed 1234 is heard
   as **dance** in both moods. At 72 bpm both seeds are heard as ballad: percussive share falls from
   0.23-0.37 to 0.06-0.08, onset density from 2.4 to 1.5 per second, and CLAP energy from about 0 to
   -0.16. **c (72 bpm plus the soft caption) is the best** (p 0.81, margin +0.017). The ballad and
   soft-acoustic labels stay close, which is expected for neighbouring styles.
4. **Bhangra already sounds like bhangra today.** p is 0.91-0.99 at 96 bpm. At 160 bpm (b) it stays
   bhangra (+0.041, about the same). **The stronger caption made it worse** (+0.019; one seed drops to
   p 0.70 as the dance label rises), and thinking turned it into dance. For bhangra, keep today's
   caption. Either 96 or 160 works on these numbers; choose it from the real bhangra references once
   they are downloaded.
5. **Bollywood dance: c is by far the biggest win.** Today's request is barely dance (margin +0.003 to
   +0.038; at 96 bpm dance and bhangra almost tie). 124 bpm alone gives +0.037. **124 bpm plus the strong
   caption gives +0.136 on both seeds, with p 1.00.**
6. **5Hz LM (`thinking`, `use_cot_caption`).** The server already has the 0.6B LM loaded: results report
   `lm_model: acestep-5Hz-lm-0.6B`, even though `/health` shows `loaded_lm_model: null`. So
   `thinking: true` ran without error. No model was loaded by this test. It adds about 4-8 s per song
   (LM phase 3.7-7.6 s). Results are mixed: rock improved slightly (+0.108, the highest energy, one
   seed), bhangra flipped to dance, and `use_cot_caption` added nothing (+0.067). It is not worth
   turning on for everyone.
7. **Sampler knobs.** `inference_steps: 16` does nothing on turbo: the server clamps turbo to 8 steps
   (`service_generate_request.py`), and every metric is identical to c. `guidance_scale` and `shift`
   only act on base models (docs/en/API.md), so they were not tested. `infer_method: "sde"` was worse
   (rock p 0.74, margin +0.011, quieter).
8. **Noise.** The seed changes results about as much as some parameters do: the ballad baseline is
   dance with one seed and ballad with the other. With n = 2, treat margin differences under about 0.03
   as noise. The clear effects are ballad 96 → 72, dance c, and rock c on energy and loudness.

**Recommendation for the caption and tempo work:** derive bpm from the genre, not the mood: ballad
about 72, dance about 124, rock about 120-140. Use energetic, vocal-delivery caption words for rock and
dance, and soft ones for ballads. Keep the current bhangra caption. Leave `thinking`, steps and sde as
they are.

## Caveats

- CLAP (`clap-htsat-unfused`) treats "rock" as western rock. Real Urdu/Hindi sufi rock scores rock only
  3/5 times (the rest come out as ghazal or bhangra), so use the margin as a relative measure between
  variants, not an absolute verdict. `laion/larger_clap_music` loads with an untrained text tower under
  transformers 4.57 and 5.x (every similarity is about 0); `style_eval.py` refuses any model that fails
  a sine-tone sanity check.
- RMS of the raw ACE-Step WAVs (-17 to -22 dB) is not comparable with mastered commercial tracks (-13.6
  dB). Compare loudness only between variants.
- Vocal share is a coarse CLAP judgement on 10 s windows (6 windows per song, so steps of 0.17).

## Reproduce

```
uv venv -p python3.12 .venv && VIRTUAL_ENV=.venv uv pip install -r requirements.txt
node --experimental-transform-types --no-warnings apps/style-lora/eval/test_songs.ts > baseline.json
python3 generate.py baseline.json OUT_DIR            # 29 jobs, one at a time, waits while the server is busy
.venv/bin/python style_eval.py OUT_DIR --out generated.jsonl --csv generated.csv
python3 table.py generated.jsonl [--real real.jsonl]
```

## Style LoRA eval (base vs LoRA)

`generate.py --plan lora` renders each test song (now including `urdu-ghazal` for the classical family) as a
user gets it: the genre's medium tempo and the song's natural mood (`params.app` from `test_songs.ts`),
seeds 1234, 777 and 4242. Each is rendered on the plain model (`__base`) and with its family's LoRA
(`__lora`), so every LoRA render has a same-seed base partner. `table.py` then adds a per-song summary
with the mean CLAP margin, energy and tempo error of both arms and a verdict. "better" or "worse" means
the mean margin moved by more than 0.03 (the seed noise above) and most seeds agree.

```
python3 generate.py baseline.json OUT --plan lora --loras "rock=D:/songmate-style/loras/v1/rock,..." [--dry-run]
.venv/bin/python style_eval.py OUT --out lora.jsonl
python3 table.py lora.jsonl
```

The server has one LoRA for every job, so while this runs real users' songs get the eval's LoRA. The
script waits for an idle server before each job and always unloads the LoRA at the end. A LoRA that fails
to load is reported as NOT MEASURED (exit 1). Its renders are skipped, never made on the plain model.
