"""
Rewrite the captions of prepared datasets after captions.py changed, without running Whisper again.

    python recaption.py --root D:\\songmate-style rock punjabi romantic dance classical [--no-era] [--dry-run]

Reads <root>/data/manifest.jsonl and <root>/datasets/<family>/dataset.json, recomputes each sample's
"caption" and "genre" from its source song, and writes dataset.json back (the old one is kept as
dataset.json.bak). Delete <root>/tensors/<family> afterwards: the trainer keeps tensors that exist, and
they hold the old captions.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import captions  # noqa: E402
from prepare_dataset import read_manifest  # noqa: E402


def recaption(dataset_json: Path, songs: dict, with_era: bool, dry_run: bool) -> tuple[int, int]:
    d = json.loads(dataset_json.read_text(encoding="utf-8"))
    changed = 0
    for s in d["samples"]:
        song = songs.get(s.get("source_id"))
        if song is None:
            raise SystemExit(f"{dataset_json}: {s.get('id')} has source_id {s.get('source_id')!r}, not in the manifest")
        cap = captions.caption(song.genre, song.language, song.vocal, song.era, with_era=with_era)
        genre = captions.genre_caption(song.genre)
        if (s.get("caption"), s.get("genre")) != (cap, genre):
            changed += 1
            if changed == 1:
                print(f"  was: {s.get('caption')}\n  now: {cap}")
        s["caption"], s["genre"] = cap, genre
    if changed and not dry_run:
        shutil.copyfile(dataset_json, dataset_json.with_suffix(".json.bak"))
        dataset_json.write_text(json.dumps(d, ensure_ascii=False, indent=2), encoding="utf-8")
    return changed, len(d["samples"])


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("families", nargs="+")
    ap.add_argument("--root", required=True)
    ap.add_argument("--manifest", help="default: <root>/data/manifest.jsonl")
    ap.add_argument("--no-era", action="store_true", help="as prepare_dataset.py --no-era")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    root = Path(args.root)
    songs_list, _ = read_manifest(Path(args.manifest) if args.manifest else root / "data" / "manifest.jsonl")
    songs = {s.id: s for s in songs_list}
    for f in args.families:
        changed, n = recaption(root / "datasets" / f / "dataset.json", songs, not args.no_era, args.dry_run)
        print(f"[{f}] {changed}/{n} captions {'would change' if args.dry_run else 'rewritten'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
