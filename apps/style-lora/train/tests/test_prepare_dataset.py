"""
Tests for the style-LoRA dataset prep. No GPU, no Whisper (stub transcriber).

  python -m unittest discover -s apps/style-lora/train/tests -v

Needs numpy, scipy and soundfile. With ACESTEP_DIR pointing at an ACE-Step 1.5 checkout
(commit ca1e85f) the output is also checked with ACE-Step's own dataset readers.
"""

from __future__ import annotations

import json
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

TRAIN = Path(__file__).resolve().parents[1]
REPO = TRAIN.parents[2]
sys.path.insert(0, str(TRAIN))

import captions  # noqa: E402
import lyrics as lyr  # noqa: E402
import prepare_dataset as prep  # noqa: E402

ACESTEP_TS = REPO / "apps" / "api" / "src" / "music" / "acestep.ts"


def _ts_block(src: str, name: str) -> str:
    m = re.search(rf"const {name}[^=]*=\s*\{{(.*?)\n\}};", src, re.S)
    assert m, f"{name} not found in acestep.ts"
    return m.group(1)


class CaptionParity(unittest.TestCase):
    """captions.py must keep SongMate's words (apps/api/src/music/acestep.ts)."""

    @classmethod
    def setUpClass(cls):
        cls.src = ACESTEP_TS.read_text(encoding="utf-8")

    def test_genre_caption_table(self):
        block = _ts_block(self.src, "GENRE_CAPTION")
        ts = {}
        for m in re.finditer(r"^\s*(\w+):\s*\{(.*?)\},?\s*$", block, re.M):
            fields = dict(re.findall(r"(style|instruments|groove|vocal):\s*'([^']*)'", m.group(2)))
            ts[m.group(1)] = (fields.get("style"), fields.get("instruments"), fields.get("groove"), fields.get("vocal"))
        self.assertEqual(ts, captions.GENRE_CAPTION)

    def test_rhythm_tables(self):
        rs = {}
        for m in re.finditer(r"^\s*(\w+):\s*\{\s*caption:\s*'([^']*)'(?:,\s*timeSignature:\s*'(\d)')?\s*\}", _ts_block(self.src, "RHYTHM_STYLE"), re.M):
            rs[m.group(1)] = (m.group(2), m.group(3))
        self.assertEqual(rs, captions.RHYTHM_STYLE)
        auto = dict(re.findall(r"^\s*(\w+):\s*'(\w+)'", _ts_block(self.src, "AUTO_RHYTHM"), re.M))
        self.assertEqual(auto, captions.AUTO_RHYTHM)

    def test_languages(self):
        lang = dict(re.findall(r"^\s*(\w+):\s*'(\w+)'", _ts_block(self.src, "ACESTEP_LANGUAGE"), re.M))
        self.assertEqual(lang, captions.ACESTEP_LANGUAGE)

    def test_families_use_known_genres(self):
        for fam, genres in captions.FAMILIES.items():
            for g in genres:
                self.assertIn(g, captions.GENRE_CAPTION, f"{fam}: {g}")


class Captions(unittest.TestCase):
    def test_caption(self):
        self.assertEqual(
            captions.caption("sufiRock", "hindi", "male", "2010s"),
            "sufi rock, high energy, distorted electric guitars, live drums, harmonium, driving rock beat, hard-hitting drums, "
            "soaring powerful soulful vocal, male lead vocal, 2010s sound, Hindi lyrics",
        )
        # SongMate's order: genre, rhythm, then the genre's vocal
        self.assertEqual(
            captions.caption("ghazal", "urdu", "duet", "1980s"),
            "classical ghazal, slow and unhurried, harmonium, tabla, sarangi, sparse intimate setting, "
            "dadra taal, lilting 6/8 tabla groove, unhurried vocal with graceful ornaments, "
            "male and female duet vocals, alternating lines, 1980s sound, Urdu lyrics",
        )
        # a decade already in the style is not repeated; English has no language words
        self.assertEqual(
            captions.caption("bollywood90s", "english", "female", "1990s"),
            "1990s Bollywood film song, violins, dholak, flute, keyboards, bouncy dholak groove, melodious playback vocal, female lead vocal",
        )
        # unknown singer: no voice words after the genre's vocal
        self.assertTrue(captions.caption("punjabiPop", "hinglish", "", "").endswith("confident catchy Punjabi vocal, Hindi and English lyrics"))
        # a genre with no groove words
        self.assertEqual(captions.genre_caption("bhangra"), "Punjabi bhangra, dhol, tumbi, hand claps")

    def test_metas(self):
        self.assertEqual(captions.key_scale("E minor"), "E Minor")
        self.assertEqual(captions.key_scale("c#major"), "C# Major")
        self.assertEqual(captions.key_scale("Bb  Minor"), "Bb Minor")
        self.assertEqual(captions.key_scale(""), "")
        self.assertEqual(captions.time_signature("rock"), "4")
        self.assertEqual(captions.time_signature("thumri"), "6")
        self.assertEqual(captions.language_code("Punjabi"), "pa")
        self.assertEqual(captions.language_code("klingon"), "unknown")


class Lyrics(unittest.TestCase):
    def test_clean(self):
        S = lyr.Segment
        segs = [
            S(0, 2, " Thanks for watching! "),
            S(2, 4, "पहली पंक्ति"),
            S(4, 6, "la la la la la la la la", compression_ratio=3.0),
            S(6, 8, "maybe", avg_logprob=-1.5, no_speech_prob=0.9),
            S(8, 9, "♪"),
        ] + [S(10 + i, 11 + i, "same line") for i in range(8)]
        out = lyr.clean_segments(segs)
        self.assertEqual([s.text for s in out], ["पहली पंक्ति"] + ["same line"] * 4)

    def test_sections_and_window(self):
        S = lyr.Segment
        segs = [
            S(10, 12, "raat ki baatein chaand ke saath"), S(12.5, 14, "dil ne kaha thaam lo haath"),
            S(20, 22, "Tu hi mera sapna"), S(22.2, 24, "tu hi mera apna"),
            S(30, 32, "baarish ki boondein gungunayein"), S(32.3, 34, "khushboo hawa mein ghul jaaye"),
            S(40, 42, "tu hi mera sapna!"), S(42.1, 44, "Tu hi mera apna"),
        ]
        text = lyr.lyrics_text(segs)
        self.assertEqual(
            text,
            "[Verse 1]\nraat ki baatein chaand ke saath\ndil ne kaha thaam lo haath\n\n[Chorus]\nTu hi mera sapna\ntu hi mera apna\n\n"
            "[Verse 2]\nbaarish ki boondein gungunayein\nkhushboo hawa mein ghul jaaye\n\n[Chorus]\ntu hi mera sapna!\nTu hi mera apna",
        )
        w = lyr.window(segs, 19, 35)
        self.assertEqual([s.text for s in w], ["Tu hi mera sapna", "tu hi mera apna", "baarish ki boondein gungunayein", "khushboo hawa mein ghul jaaye"])
        self.assertAlmostEqual(w[0].start, 1.0)
        self.assertEqual(lyr.lyrics_text([]), "")

    def test_inference_wrapper(self):
        # acestep/core/generation/handler/prompt_utils.py:27-29
        self.assertEqual(lyr.format_for_encoder("[Verse 1]\nx", "hi"), "# Languages\nhi\n\n# Lyric\n[Verse 1]\nx<|endoftext|>")


class Clips(unittest.TestCase):
    def test_windows(self):
        self.assertEqual(prep.clip_windows(300, 0, 240, 30), [(0.0, 240)])
        self.assertEqual(prep.clip_windows(100, 0, 240, 30), [(0.0, 100)])
        self.assertEqual(prep.clip_windows(20, 0, 240, 30), [])
        self.assertEqual(prep.clip_windows(250, 120, 240, 30), [(0.0, 120.0), (120.0, 240.0)])
        self.assertEqual(prep.clip_windows(275, 120, 240, 30), [(0.0, 120.0), (120.0, 240.0), (240.0, 275)])


def make_fake(root: Path) -> None:
    sr = 44100
    rows = [
        ("vidRock1", "rock", "sufiRock", "hindi", "male", "2010s", 40.0, 131.6, "E minor"),
        ("vidRock2", "rock", "rock", "english", "female", "2000s", 70.0, None, ""),
        ("vidShort", "rock", "rock", "hindi", "male", "2010s", 8.0, 100.0, "G major"),
        ("vidClass", "classical", "thumri", "hindi", "female", "1970s", 35.0, 72.0, "D major"),
    ]
    with (root / "manifest.jsonl").open("w", encoding="utf-8") as fh:
        for vid, fam, genre, lang, vocal, era, dur, bpm, key in rows:
            t = np.arange(int(dur * sr)) / sr
            x = (0.2 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)
            p = root / "raw" / fam / f"{vid}.flac"
            p.parent.mkdir(parents=True, exist_ok=True)
            sf.write(str(p), x, sr, format="FLAC")  # mono on purpose
            fh.write(json.dumps({"id": vid, "file": f"raw/{fam}/{vid}.flac", "family": fam, "genre": genre, "title": "t",
                                 "artist": "a", "language": lang, "vocal": vocal, "era": era, "duration_s": dur,
                                 "bpm": bpm, "key": key, "source": "youtube", "url": "u"}) + "\n")
        fh.write(json.dumps({"id": "vidMissing", "file": "raw/rock/nope.flac", "family": "rock", "genre": "rock"}) + "\n")
        fh.write('{"id": "half')


class EndToEnd(unittest.TestCase):
    def run_prep(self, *extra: str) -> tuple[Path, dict]:
        tmp = Path(self.tmp.name)
        args = prep.build_parser().parse_args(
            ["--data-root", str(tmp / "data"), "--out", str(tmp / "out"), "--transcriber", "stub", *extra])
        return tmp / "out", prep.prepare(args)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        (Path(self.tmp.name) / "data").mkdir()
        make_fake(Path(self.tmp.name) / "data")

    def tearDown(self):
        self.tmp.cleanup()

    def test_whole_songs(self):
        out, reports = self.run_prep("--families", "rock,classical")
        rock = json.loads((out / "rock" / "dataset.json").read_text(encoding="utf-8"))
        self.assertEqual(rock["metadata"]["num_samples"], 2)
        self.assertEqual(rock["metadata"]["genre_ratio"], 0)
        s = {x["id"]: x for x in rock["samples"]}
        a = s["vidRock1"]
        self.assertEqual(a["audio_path"], "audio/vidRock1.flac")
        self.assertEqual((a["bpm"], a["keyscale"], a["timesignature"], a["duration"], a["language"]), (132, "E Minor", "4", 40, "hi"))
        self.assertTrue(a["lyrics"].startswith("# Languages\nhi\n\n# Lyric\n[Verse 1]\n"))
        self.assertTrue(a["lyrics"].endswith("<|endoftext|>"))
        self.assertFalse(a["is_instrumental"])
        self.assertEqual(s["vidRock2"]["bpm"], None)
        self.assertEqual(s["vidRock2"]["language"], "en")
        info = sf.info(str(out / "rock" / "audio" / "vidRock1.flac"))
        self.assertEqual((info.samplerate, info.channels), (48000, 2))
        self.assertAlmostEqual(info.duration, 40.0, places=2)
        reasons = {x["id"]: x["reason"] for x in reports["rock"]["skipped"]}
        self.assertIn("too short", reasons["vidShort"])
        self.assertIn("audio missing", reasons["vidMissing"])
        cls = json.loads((out / "classical" / "dataset.json").read_text(encoding="utf-8"))["samples"][0]
        self.assertEqual(cls["timesignature"], "6")
        self.assertTrue((out / "_transcripts" / "vidRock1.json").is_file())

    def test_clips_and_raw_lyrics(self):
        out, _ = self.run_prep("--families", "rock", "--clip-seconds", "30", "--lyrics-format", "raw", "--section-tags", "none")
        rock = json.loads((out / "rock" / "dataset.json").read_text(encoding="utf-8"))
        ids = [x["id"] for x in rock["samples"]]
        self.assertEqual(ids, ["vidRock1_c01", "vidRock2_c01", "vidRock2_c02"])
        c2 = rock["samples"][2]
        self.assertEqual((c2["clip_start_s"], c2["clip_end_s"], c2["duration"]), (30.0, 60.0, 30))
        self.assertFalse(c2["lyrics"].startswith("#"))
        self.assertNotIn("[Verse", c2["lyrics"])

    def test_instrumental_mode(self):
        out, reports = self.run_prep("--families", "rock", "--transcriber", "none")
        rock = json.loads((out / "rock" / "dataset.json").read_text(encoding="utf-8"))
        self.assertTrue(all(x["is_instrumental"] for x in rock["samples"]))
        self.assertTrue(rock["samples"][0]["lyrics"].endswith("[Instrumental]<|endoftext|>"))

    @unittest.skipUnless(os.environ.get("ACESTEP_DIR"), "set ACESTEP_DIR to check with ACE-Step's own readers")
    def test_acestep_readers(self):
        sys.path.insert(0, os.environ["ACESTEP_DIR"])
        from acestep.training.dataset_builder_modules.models import AudioSample
        from acestep.training_v2.preprocess_discovery import discover_audio_files, load_dataset_metadata, load_sample_metadata
        from acestep.training_v2.preprocess_prompt import build_simple_prompt

        out, _ = self.run_prep("--families", "rock")
        dj = str(out / "rock" / "dataset.json")
        files = discover_audio_files(None, dj)
        self.assertEqual([f.name for f in files], ["vidRock1.flac", "vidRock2.flac"])
        meta = load_sample_metadata(dj, files)
        self.assertEqual(load_dataset_metadata(dj)["genre_ratio"], 0)
        prompt = build_simple_prompt(meta["vidRock1.flac"])
        self.assertIn("# Caption\nsufi rock, electric guitars", prompt)
        self.assertIn("- bpm: 132\n- timesignature: 4\n- keyscale: E Minor\n- duration: 40 seconds\n", prompt)
        raw = json.loads(Path(dj).read_text(encoding="utf-8"))
        sample = AudioSample.from_dict(raw["samples"][0])
        self.assertEqual(sample.bpm, 132)
        self.assertTrue(sample.labeled)


if __name__ == "__main__":
    unittest.main()
