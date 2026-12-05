#!/usr/bin/env python3
"""
Preprocess and train one style LoRA (or all five) with ACE-Step 1.5's own trainer.

Runs with the ACE-Step venv's Python, in --root (the trainer only reads and writes under its
working directory: acestep/training/path_safety.py:35, used by data_module.py:57 and
lora_checkpoint.py:40, so tensors/ and output/ must be inside the folder it runs in):
  1. preprocess: python -m acestep.training_v2.cli.train_fixed --preprocess
       --dataset-json <root>/datasets/<family>/dataset.json --tensor-output <root>/tensors/<family>
  2. train:      python -m acestep.training_v2.cli.train_fixed   (or `train.py vanilla`)
       --dataset-dir <root>/tensors/<family> --output-dir <root>/output/<family> ...

Hyperparameters come from configs/<family>.json. With "epochs": null the epoch count is
target_sample_passes / samples, clamped to [min, max]. 1700 passes fits all five families in about 3.4 h on
the 5060 Ti (README "Time budget"). Side-Step's guide asks for more (50+ songs ->
50-100 epochs, 10-50 songs -> 100-200).

Usage (Windows, see README):
  python train_family.py rock --root D:\\songmate-style --acestep D:\\songmate-acestep\\ACE-Step-1.5
  python train_family.py all --step preprocess
  python train_family.py rock --epochs 1 --dry-run        # print the commands only
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Optional

HERE = Path(__file__).resolve().parent
FAMILIES = ["rock", "punjabi", "romantic", "dance", "classical"]


def load_config(family: str, config_dir: Path) -> dict:
    return json.loads((config_dir / f"{family}.json").read_text(encoding="utf-8"))


def count_samples(dataset_json: Path) -> int:
    d = json.loads(dataset_json.read_text(encoding="utf-8"))
    return len(d["samples"] if isinstance(d, dict) else d)


def auto_epochs(cfg: dict, n_samples: int) -> int:
    t = cfg["train"]
    if t.get("epochs"):
        return int(t["epochs"])
    a = t.get("auto_epochs", {"target_sample_passes": 6000, "min": 40, "max": 300})
    return int(max(a["min"], min(a["max"], round(a["target_sample_passes"] / max(1, n_samples)))))


def default_python(acestep: Path) -> str:
    win = acestep / ".venv" / "Scripts" / "python.exe"
    nix = acestep / ".venv" / "bin" / "python"
    return str(win if win.exists() else nix if nix.exists() else sys.executable)


def preprocess_cmd(py: str, cfg: dict, ckpt: Path, dataset_json: Path, tensors: Path, device: str, precision: str) -> list[str]:
    return [
        py, "-m", "acestep.training_v2.cli.train_fixed",
        "--preprocess",
        "--checkpoint-dir", str(ckpt),
        "--model-variant", cfg["model_variant"],
        "--dataset-json", str(dataset_json),
        "--tensor-output", str(tensors),
        "--max-duration", str(cfg.get("max_duration", 240)),
        "--device", device,
        "--precision", precision,
    ]


def train_cmd(py: str, acestep: Path, cfg: dict, ckpt: Path, tensors: Path, out: Path, epochs: int, device: str, precision: str,
              resume: Optional[str], save_every: Optional[int]) -> list[str]:
    a, t, inf = cfg["adapter"], cfg["train"], cfg.get("inference", {})
    trainer = cfg.get("trainer", "fixed")
    if trainer == "fixed":
        head = [py, "-m", "acestep.training_v2.cli.train_fixed"]
    elif trainer == "vanilla":  # ACE-Step's original turbo trainer (discrete shift-3 timesteps, no CFG dropout)
        head = [py, str(acestep / "train.py"), "--plain", "--yes", "vanilla"]
    else:
        raise SystemExit(f"unknown trainer {trainer!r}")
    cmd = head + [
        "--checkpoint-dir", str(ckpt),
        "--model-variant", cfg["model_variant"],
        "--dataset-dir", str(tensors),
        "--output-dir", str(out),
        "--device", device,
        "--precision", precision,
        "--adapter-type", a.get("type", "lora"),
        "--rank", str(a["rank"]),
        "--alpha", str(a["alpha"]),
        "--dropout", str(a["dropout"]),
        "--target-modules", *a["target_modules"],
        "--attention-type", a.get("attention_type", "both"),
        "--lr", str(t["learning_rate"]),
        "--batch-size", str(t["batch_size"]),
        "--gradient-accumulation", str(t["gradient_accumulation"]),
        "--epochs", str(epochs),
        "--warmup-steps", str(t["warmup_steps"]),
        "--weight-decay", str(t["weight_decay"]),
        "--max-grad-norm", str(t["max_grad_norm"]),
        "--optimizer-type", t["optimizer"],
        "--scheduler-type", t["scheduler"],
        "--save-every", str(save_every or t["save_every"]),
        "--seed", str(t["seed"]),
        "--shift", str(inf.get("shift", 3.0)),
        "--num-inference-steps", str(inf.get("inference_steps", 8)),
        "--gradient-checkpointing" if t.get("gradient_checkpointing", True) else "--no-gradient-checkpointing",
        "--offload-encoder" if t.get("offload_encoder") else "--no-offload-encoder",
    ]
    if trainer == "fixed":
        cmd = cmd[:3] + ["--plain", "--yes"] + cmd[3:] + ["--cfg-ratio", str(t.get("cfg_ratio", 0.15))]
    if resume:
        cmd += ["--resume-from", resume]
    return cmd


def quote(cmd: list[str]) -> str:
    return " ".join(f'"{c}"' if (" " in c or not c) else c for c in cmd)


def run(cmd: list[str], cwd: Path, log: Path) -> int:
    """Run with live output, also appended to log."""
    env = dict(os.environ)
    env.update({"PYTHONUNBUFFERED": "1", "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"})
    log.parent.mkdir(parents=True, exist_ok=True)
    with log.open("a", encoding="utf-8") as fh:
        fh.write(f"\n===== {time.strftime('%Y-%m-%d %H:%M:%S')} {quote(cmd)}\n")
        p = subprocess.Popen(cmd, cwd=str(cwd), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             text=True, encoding="utf-8", errors="replace")
        assert p.stdout is not None
        for line in p.stdout:
            sys.stdout.write(line)
            fh.write(line)
        return p.wait()


def join_dash_values(argv: list[str]) -> list[str]:
    """`--output-suffix -test` -> `--output-suffix=-test`: argparse reads a value starting with '-' as an option,
    and job-train.ps1 passes train-args.txt split on spaces."""
    out: list[str] = []
    i = 0
    while i < len(argv):
        if argv[i] == "--output-suffix" and i + 1 < len(argv):
            out.append(f"--output-suffix={argv[i + 1]}")
            i += 2
        else:
            out.append(argv[i])
            i += 1
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("family", help=f"one of {', '.join(FAMILIES)}, or all")
    ap.add_argument("--root", default=r"D:\songmate-style", help="datasets/, tensors/, output/, logs/ live here")
    ap.add_argument("--acestep", default=r"D:\songmate-acestep\ACE-Step-1.5", help="ACE-Step checkout (commit ca1e85f)")
    ap.add_argument("--checkpoint-dir", help="default: <acestep>/checkpoints")
    ap.add_argument("--python", help="ACE-Step venv python (default: <acestep>/.venv)")
    ap.add_argument("--config-dir", default=str(HERE / "configs"))
    ap.add_argument("--step", choices=["preprocess", "train", "all"], default="all")
    ap.add_argument("--epochs", type=int, help="override the config / auto epoch count")
    ap.add_argument("--save-every", type=int, help="override save_every")
    ap.add_argument("--output-suffix", default="", help="e.g. -test: writes output/<family>-test")
    ap.add_argument("--resume", help="checkpoint dir to resume from (output/<family>/checkpoints/epoch_N)")
    ap.add_argument("--device", default="auto", help="auto, cuda, cuda:0, mps, cpu")
    ap.add_argument("--precision", default="auto", choices=["auto", "bf16", "fp16", "fp32"], help="auto = bf16 on CUDA")
    ap.add_argument("--sec-per-step", type=float, default=1.35,
                    help="for the time estimate only: seconds per sample-step at 240 s (rock trial on the 5060 Ti: 1.30 s at 231 s)")
    ap.add_argument("--dry-run", action="store_true", help="print the commands, run nothing")
    args = ap.parse_args(join_dash_values(sys.argv[1:]))

    families = FAMILIES if args.family == "all" else [args.family]
    for f in families:
        if f not in FAMILIES:
            raise SystemExit(f"unknown family {f!r}")
    root = Path(args.root).resolve()
    acestep = Path(args.acestep).resolve()
    ckpt = Path(args.checkpoint_dir) if args.checkpoint_dir else acestep / "checkpoints"
    py = args.python or default_python(acestep)

    for family in families:
        cfg = load_config(family, Path(args.config_dir))
        dataset_json = root / "datasets" / family / "dataset.json"
        tensors = root / "tensors" / family
        out = root / "output" / f"{family}{args.output_suffix}"
        log = root / "logs" / f"{family}{args.output_suffix}.log"
        if not dataset_json.is_file() and not args.dry_run:
            print(f"[{family}] {dataset_json} missing: run prepare_dataset.py first")
            return 1
        n = count_samples(dataset_json) if dataset_json.is_file() else 0
        epochs = args.epochs or auto_epochs(cfg, n)
        steps = n * epochs
        mean_len = 240.0
        if dataset_json.is_file():
            d = json.loads(dataset_json.read_text(encoding="utf-8"))
            durs = [s.get("duration", 240) for s in d["samples"]]
            mean_len = sum(durs) / max(1, len(durs))
        est_h = steps * args.sec_per_step * (mean_len / 240.0) / 3600
        print(f"[{family}] {n} samples (mean {mean_len:.0f}s) x {epochs} epochs = {steps} sample-steps, "
              f"about {est_h:.1f} h at {args.sec_per_step}s/step for 240 s")

        if args.step in ("preprocess", "all"):
            cmd = preprocess_cmd(py, cfg, ckpt, dataset_json, tensors, args.device, args.precision)
            print(f"[{family}] preprocess:\n  cd {root}\n  {quote(cmd)}")
            if not args.dry_run:
                rc = run(cmd, root, log)
                # A pass-2 failure leaves <clip>.tmp.pt behind; the trainer (no manifest.json) would load it as a sample.
                for tmp in (tensors.glob("*.tmp.pt") if tensors.is_dir() else []):
                    print(f"[{family}] removing unfinished {tmp.name}")
                    tmp.unlink()
                pts = len(list(tensors.glob("*.pt"))) if tensors.is_dir() else 0
                print(f"[{family}] preprocess exit {rc}, {pts}/{n} tensors in {tensors}")
                if rc != 0 or pts == 0:
                    return rc or 1
        if args.step in ("train", "all"):
            cmd = train_cmd(py, acestep, cfg, ckpt, tensors, out, epochs, args.device, args.precision, args.resume, args.save_every)
            print(f"[{family}] train:\n  cd {root}\n  {quote(cmd)}")
            if not args.dry_run:
                rc = run(cmd, root, log)
                final = out / "final" / "adapter_config.json"
                print(f"[{family}] train exit {rc}; LoRA: {final.parent if final.is_file() else 'NOT WRITTEN'}")
                if rc != 0 or not final.is_file():
                    return rc or 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
