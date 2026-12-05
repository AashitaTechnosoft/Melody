"""Tests for train_family.py: argument handling, epoch counts and the trainer commands. No GPU."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

TRAIN = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TRAIN))

import train_family as tf  # noqa: E402


class TrainFamilyTest(unittest.TestCase):
    def test_suffix_starting_with_dash(self):
        # job-train.ps1 splits train-args.txt on spaces: "--epochs 1 --output-suffix -test"
        self.assertEqual(
            tf.join_dash_values(["rock", "--epochs", "1", "--output-suffix", "-test"]),
            ["rock", "--epochs", "1", "--output-suffix=-test"],
        )
        self.assertEqual(tf.join_dash_values(["rock", "--output-suffix=-x"]), ["rock", "--output-suffix=-x"])

    def test_configs_load_and_epochs_in_range(self):
        for family in tf.FAMILIES:
            cfg = tf.load_config(family, TRAIN / "configs")
            self.assertEqual(cfg["family"], family)
            a = cfg["train"].get("auto_epochs")
            for n in (1, 50, 200, 2000):
                e = tf.auto_epochs(cfg, n)
                if cfg["train"].get("epochs"):
                    self.assertEqual(e, cfg["train"]["epochs"])
                else:
                    self.assertGreaterEqual(e, a["min"])
                    self.assertLessEqual(e, a["max"])

    def test_train_cmd_paths_and_flags(self):
        cfg = tf.load_config("rock", TRAIN / "configs")
        root = Path("/r")
        cmd = tf.train_cmd("py", Path("/ace"), cfg, Path("/ace/checkpoints"), root / "tensors" / "rock",
                           root / "output" / "rock-test", 1, "auto", "auto", None, None)
        self.assertEqual(cmd[:5], ["py", "-m", "acestep.training_v2.cli.train_fixed", "--plain", "--yes"])
        self.assertIn(str(root / "output" / "rock-test"), cmd)
        self.assertEqual(cmd[cmd.index("--epochs") + 1], "1")
        self.assertIn("--cfg-ratio", cmd)


if __name__ == "__main__":
    unittest.main()
