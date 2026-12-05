"""
Training captions in SongMate's own caption style.

A port of the caption pieces of apps/api/src/music/acestep.ts (GENRE_CAPTION, RHYTHM_STYLE,
AUTO_RHYTHM, ACESTEP_LANGUAGE, keyScale(), timeSignature(), caption()), so a LoRA is trained on
the words SongMate sends at generation time. tests/test_prepare_dataset.py checks the tables
against acestep.ts, so a change there fails the test until this file follows.

Differences from caption(), because the dataset knows other things than a SongMate song:
- no mood and no "light" words (the manifest has neither);
- the singer's gender is named ("expressive male lead vocal"); duets use SongMate's words;
- the era is added ("2010s sound") unless it is already in the genre's style words.
"""

from __future__ import annotations

import re
from typing import Optional

# Same entries as GENRE_CAPTION in acestep.ts: genre id -> (style, default instruments, rest).
GENRE_CAPTION: dict[str, tuple[str, Optional[str], Optional[str]]] = {
    "pop": ("catchy pop", None, None),
    "bollywood": ("Bollywood film song", "tabla, strings, acoustic guitar", None),
    "acoustic": ("acoustic", "fingerpicked guitar, soft percussion", None),
    "rnb": ("R&B, smooth groove", "electric piano", None),
    "rock": ("rock", "electric guitars, live drums", None),
    "lofi": ("lo-fi, mellow beat", "warm keys", "vinyl texture"),
    "edm": ("EDM", "synth leads", "four-on-the-floor beat"),
    "ghazal": ("classical ghazal", "harmonium, tabla, sarangi", "unhurried vocal with graceful ornaments"),
    "filmiGhazal": ("Bollywood film ghazal", "lush strings, bansuri flute, santoor, tabla", "tender romantic vocal"),
    "modernGhazal": ("modern ghazal", "piano, soft synth pads, acoustic guitar, light tabla", "smooth vocal"),
    "sufiGhazal": ("sufi ghazal", "harmonium, dholak, tabla, hand claps", "soulful devotional vocal"),
    "dancePop": ("dance pop, bright and upbeat", "synths, punchy drums", None),
    "house": ("house music", "deep bass, piano stabs", "four-on-the-floor beat, soulful lead vocal singing throughout"),
    "disco": ("disco, funky groove", "rhythm guitar, strings, slap bass", "four-on-the-floor beat"),
    "bollywoodRomantic": ("romantic Bollywood ballad", "strings, piano, acoustic guitar, soft tabla", "tender heartfelt vocal"),
    "bollywoodDance": ("Bollywood dance number, festive", "dhol, synths, brass, claps", "energetic vocal"),
    "bollywood90s": ("1990s Bollywood film song", "violins, dholak, flute, keyboards", "melodious playback vocal"),
    "retroBollywood": ("retro 1960s Bollywood film song", "vintage strings, accordion, bongos, tabla", "classic playback vocal"),
    "qawwali": ("qawwali", "harmonium, dholak, tabla, group hand claps", "powerful devotional lead vocal with chorus responses"),
    "sufiRock": ("sufi rock", "electric guitars, live drums, harmonium", "soaring soulful vocal"),
    "bhangra": ("Punjabi bhangra", "dhol, tumbi, hand claps", "high-energy folk vocal"),
    "punjabiPop": ("Punjabi pop", "tumbi hook, 808 bass, crisp drums", "catchy vocal"),
    "garba": ("Gujarati garba folk dance", "dhol, dholak, hand claps, shehnai", "festive group vocal"),
    "rajasthaniFolk": ("Rajasthani folk", "sarangi, dholak, khartal, morchang", "earthy folk vocal"),
    "baul": ("Bengali baul folk", "ektara, dotara, khol, flute", "free heartfelt folk vocal"),
    "indieFolk": ("indie folk", "acoustic guitar, banjo, soft drums", "warm intimate vocal"),
    "hindustani": ("Hindustani classical", "tanpura, tabla, harmonium, sarangi", "raga-based vocal with ornaments"),
    "thumri": ("thumri, semi-classical", "harmonium, tabla, sarangi", "expressive romantic vocal with graceful ornaments"),
    "bhajan": ("bhajan, Hindu devotional song", "harmonium, tabla, manjira, flute", "peaceful devotional vocal"),
    "indianFusion": ("Indian classical fusion", "sitar, tabla, electric bass, synth pads", None),
    "softRock": ("soft rock", "clean electric guitar, piano, gentle drums", "warm vocal"),
    "country": ("country", "acoustic guitar, steel guitar, fiddle", "storytelling vocal"),
    "blues": ("blues", "electric guitar, harmonica, organ", "raw soulful vocal"),
    "hipHop": ("hip-hop, rap vocal", "808 bass, crisp drums", None),
    "jazz": ("jazz, smooth swing feel", "piano, double bass, brushed drums, saxophone", "smooth vocal"),
    "reggae": ("reggae", "offbeat guitar, deep bass, organ", "laid-back vocal"),
}

# RHYTHM_STYLE in acestep.ts: rhythm -> (caption words, ACE-Step time signature or None).
RHYTHM_STYLE: dict[str, tuple[str, Optional[str]]] = {
    "keherwa": ("keherwa taal, 8-beat tabla groove", "4"),
    "dadra": ("dadra taal, lilting 6/8 tabla groove", "6"),
    "rupak": ("rupak taal, 7-beat tabla cycle", None),
    "teentaal": ("teentaal, 16-beat tabla cycle", "4"),
    "straight": ("steady straight 4/4 beat", "4"),
    "swing": ("swing feel, shuffled groove", "4"),
    "waltz": ("3/4 waltz feel", "3"),
}

# AUTO_RHYTHM in acestep.ts: what rhythm "auto" means per genre.
AUTO_RHYTHM: dict[str, str] = {
    "ghazal": "dadra",
    "filmiGhazal": "dadra",
    "modernGhazal": "keherwa",
    "sufiGhazal": "keherwa",
    "qawwali": "keherwa",
    "thumri": "dadra",
    "hindustani": "teentaal",
    "bhajan": "keherwa",
    "jazz": "swing",
}

# ACESTEP_LANGUAGE in acestep.ts (manifest language -> ACE-Step vocal_language code).
ACESTEP_LANGUAGE: dict[str, str] = {
    "english": "en",
    "hindi": "hi",
    "hinglish": "hi",
    "punjabi": "pa",
    "urdu": "ur",
    "bengali": "bn",
    "tamil": "ta",
    "telugu": "te",
    "nepali": "ne",
    "spanish": "es",
    "french": "fr",
}

# The 5 style families and the SongMate genres each LoRA covers.
FAMILIES: dict[str, list[str]] = {
    "rock": ["rock", "sufiRock"],
    "punjabi": ["bhangra", "punjabiPop"],
    "romantic": ["bollywoodRomantic", "filmiGhazal", "modernGhazal", "acoustic", "softRock", "bollywood90s"],
    "dance": ["pop", "dancePop", "edm", "house", "disco", "bollywoodDance", "hipHop"],
    "classical": ["ghazal", "sufiGhazal", "qawwali", "hindustani", "thumri", "bhajan", "indianFusion"],
}


def genre_caption(genre: str) -> str:
    """The genre part of SongMate's caption with the genre's default instruments."""
    style, instruments, rest = GENRE_CAPTION.get(genre, (genre, None, None))
    return ", ".join(p for p in (style, instruments, rest) if p)


def song_rhythm(genre: str) -> Optional[str]:
    """SongMate's rhythm for a song left on "auto" (None: plain 4/4)."""
    return AUTO_RHYTHM.get(genre)


def time_signature(genre: str) -> Optional[str]:
    """ACE-Step time signature as SongMate sends it: the rhythm's, else "4"; None for rupak."""
    rhythm = song_rhythm(genre)
    return RHYTHM_STYLE[rhythm][1] if rhythm else "4"


def key_scale(key: Optional[str]) -> str:
    """keyScale() of acestep.ts: "E minor" -> "E Minor", "c#major" -> "C# Major"."""
    if not key:
        return ""
    m = re.match(r"^\s*([a-g])([#b]?)\s*(major|minor)\s*$", key, re.IGNORECASE)
    if not m:
        return key.strip()
    return f"{m.group(1).upper()}{m.group(2)} {m.group(3)[0].upper()}{m.group(3)[1:].lower()}"


def language_code(language: Optional[str]) -> str:
    """ACE-Step vocal_language for a manifest language ("unknown" when not mapped)."""
    return ACESTEP_LANGUAGE.get((language or "").lower(), "unknown")


def language_words(language: Optional[str]) -> str:
    """", Hindi lyrics" the way caption() writes it; "" for English or unknown."""
    lang = (language or "").lower()
    if not lang or lang == "english" or lang not in ACESTEP_LANGUAGE:
        return ""
    if lang == "hinglish":
        return ", Hindi and English lyrics"
    return f", {lang[0].upper()}{lang[1:]} lyrics"


def voice_words(vocal: Optional[str]) -> str:
    v = (vocal or "").lower()
    if v == "duet":
        return "male and female duet vocals, alternating lines"  # caption() in acestep.ts
    if v in ("male", "female"):
        return f"expressive {v} lead vocal"
    return "expressive lead vocal"  # caption() in acestep.ts


def era_words(era: Optional[str], genre: str) -> str:
    """"2010s sound"; nothing when the genre's style already names a decade."""
    e = (era or "").strip()
    if not re.fullmatch(r"(19|20)\d0s", e):
        return ""
    style = GENRE_CAPTION.get(genre, (genre, None, None))[0]
    if re.search(r"\d0s", style):
        return ""
    return f"{e} sound"


def caption(genre: str, language: Optional[str], vocal: Optional[str], era: Optional[str], with_era: bool = True) -> str:
    """Caption for one training song: genre, rhythm, voices, era, then the lyrics' language."""
    rhythm = song_rhythm(genre)
    parts = [
        genre_caption(genre),
        RHYTHM_STYLE[rhythm][0] if rhythm else "",
        voice_words(vocal),
        era_words(era, genre) if with_era else "",
    ]
    return ", ".join(p for p in parts if p) + language_words(language)
