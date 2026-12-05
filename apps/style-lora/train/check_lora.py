#!/usr/bin/env python3
"""
Quick listening check for a trained style LoRA: the same prompt and seed rendered by the plain
turbo model and with the LoRA, written side by side (<out>/<family>-base-<seed>.wav and
<family>-lora-<seed>.wav). It loads its own copy of the model, so it needs the GPU to itself
(stop the ACE-Step API first on the 16 GB card), or run it against the live API instead
(README "Check a LoRA").

Run with the ACE-Step venv's Python:
  python check_lora.py --lora D:\\songmate-style\\output\\rock\\final --family rock
  python check_lora.py --lora ...\\output\\rock\\checkpoints\\epoch_40_loss_0.41 --family rock --seconds 60
"""

from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import captions  # noqa: E402

# One test song per family, in SongMate's own caption words.
TESTS = {
    "rock": ("sufiRock", "hindi", "male", 128, "E minor"),
    "punjabi": ("bhangra", "punjabi", "male", 100, "D major"),
    "romantic": ("bollywoodRomantic", "hindi", "duet", 84, "G major"),
    "dance": ("bollywoodDance", "hindi", "female", 124, "A minor"),
    "classical": ("ghazal", "urdu", "male", 70, "C minor"),
}

LYRICS = {
    "hi": "[Verse 1]\nरात की बातें, चाँद के साथ\nदिल ने कहा, थाम लो हाथ\n\n[Chorus]\nतू ही मेरा सपना है\nतू ही मेरा अपना है",
    "pa": "[Verse 1]\nਨੱਚ ਲੈ ਸੋਹਣਿਆ, ਢੋਲ ਵੱਜਦਾ\nਦਿਲ ਮੇਰਾ ਅੱਜ ਬੜਾ ਨੱਚਦਾ\n\n[Chorus]\nਬੱਲੇ ਬੱਲੇ, ਸ਼ਾਵਾ ਸ਼ਾਵਾ",
    "ur": "[Verse 1]\nتیری یاد میں شام ڈھلی\nدل کی بات لبوں پہ چلی\n\n[Chorus]\nتو ہی میری غزل ہے",
}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--lora", required=True, help="adapter folder with adapter_config.json")
    ap.add_argument("--family", required=True, choices=sorted(TESTS))
    ap.add_argument("--project-root", default=r"D:\songmate-acestep\ACE-Step-1.5", help="folder holding checkpoints/")
    ap.add_argument("--config", default="acestep-v15-turbo")
    ap.add_argument("--out", default="lora-check")
    ap.add_argument("--seconds", type=float, default=45)
    ap.add_argument("--seed", type=int, default=1234)
    ap.add_argument("--scale", type=float, default=1.0, help="LoRA strength 0..1")
    ap.add_argument("--device", default="auto")
    ap.add_argument("--caption", help="override the test caption")
    args = ap.parse_args()

    import torch  # noqa: F401
    from acestep.handler import AceStepHandler
    from acestep.inference import GenerationConfig, GenerationParams, generate_music

    genre, language, vocal, bpm, key = TESTS[args.family]
    lang = captions.language_code(language)
    caption = args.caption or captions.caption(genre, language, vocal, None)
    params = GenerationParams(
        task_type="text2music",
        caption=caption,
        lyrics=LYRICS.get(lang, LYRICS["hi"]),
        vocal_language=lang,
        bpm=bpm,
        keyscale=captions.key_scale(key),
        timesignature=captions.time_signature(genre) or "",
        duration=args.seconds,
        inference_steps=8,
        shift=3.0,
        seed=args.seed,
        thinking=False,
        use_cot_caption=False,
        use_cot_language=False,
        use_cot_metas=False,
    )
    config = GenerationConfig(batch_size=1, use_random_seed=False, seeds=[args.seed], audio_format="wav")

    handler = AceStepHandler()
    status, ok = handler.initialize_service(
        project_root=args.project_root,
        config_path=args.config,
        device=args.device,
        use_mlx_dit=False,  # LoRA goes into the PyTorch decoder
    )
    if not ok:
        print(status)
        return 1

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    print(f"caption: {caption}")
    for tag in ("base", "lora"):
        if tag == "lora":
            msg = handler.load_lora(args.lora)
            print(msg)
            if not msg.startswith("✅"):
                return 1
            if args.scale != 1.0:
                print(handler.set_lora_scale(args.scale))
        res = generate_music(handler, None, params, config, save_dir=str(out / "_tmp"))
        if not res.success:
            print(f"{tag}: generation failed: {res.error}")
            return 1
        dst = out / f"{args.family}-{tag}-{args.seed}.wav"
        shutil.move(res.audios[0]["path"], dst)
        print(f"{tag}: {dst}")
    shutil.rmtree(out / "_tmp", ignore_errors=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
