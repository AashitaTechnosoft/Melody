"""
Training captions in SongMate's own caption style.

A port of the caption pieces of apps/api/src/music/acestep.ts (GENRE_CAPTION, RHYTHM_STYLE,
AUTO_RHYTHM, ACESTEP_LANGUAGE, keyScale(), timeSignature(), caption()), so a LoRA is trained on
the words SongMate sends at generation time. tests/test_prepare_dataset.py checks the tables
against acestep.ts, so a change there fails the test until this file follows.

Differences from caption(), because the dataset knows other things than a SongMate song:
- no mood and no "light" words (the manifest has neither);
- the singer's gender is named after the genre's vocal words ("male lead vocal"); duets use SongMate's words;
- the era is added ("2010s sound") unless it is already in the genre's style words.
"""

from __future__ import annotations

import re
from typing import Optional

# Same entries as GENRE_CAPTION in acestep.ts: genre id -> (style, default instruments, groove, vocal).
GENRE_CAPTION: dict[str, tuple[str, Optional[str], Optional[str], str]] = {
    "pop": ("catchy modern pop, upbeat", "bright synths, punchy drums, bass", "steady pop groove, polished production, big hook", "clear confident pop vocal"),
    "dancePop": ("dance pop, bright and upbeat, high energy", "synths, punchy drums", "driving four-on-the-floor beat, club energy", "bright energetic vocal"),
    "edm": ("EDM, festival energy", "synth leads, big supersaw chords", "pounding four-on-the-floor kick, build-ups and drops", "powerful anthemic vocal"),
    "house": ("house music, dancefloor energy", "deep bass, piano stabs", "four-on-the-floor beat, steady pulsing groove", "soulful lead vocal singing throughout"),
    "disco": ("disco, funky groove, upbeat", "rhythm guitar, strings, slap bass", "four-on-the-floor beat, open hi-hats, danceable", "soulful upbeat vocal"),
    "bollywood": ("Bollywood film song", "tabla, strings, acoustic guitar", "melodic film orchestration, flowing rhythm", "melodious playback vocal"),
    "bollywoodRomantic": ("romantic Bollywood ballad, slow and tender", "strings, piano, acoustic guitar, soft tabla", "gentle lush arrangement", "soft breathy tender vocal, heartfelt"),
    "bollywoodDance": ("Bollywood dance number, festive, high energy", "dhol, synths, brass, claps", "pounding dance beat, party anthem", "loud energetic vocal with chant-along hooks"),
    "bollywood90s": ("1990s Bollywood film song", "violins, dholak, flute, keyboards", "bouncy dholak groove", "melodious playback vocal"),
    "retroBollywood": ("retro 1960s Bollywood film song", "vintage strings, accordion, bongos, tabla", "swinging vintage groove", "classic playback vocal"),
    "ghazal": ("classical ghazal, slow and unhurried", "harmonium, tabla, sarangi", "sparse intimate setting", "unhurried vocal with graceful ornaments"),
    "filmiGhazal": ("Bollywood film ghazal, slow", "lush strings, bansuri flute, santoor, tabla", "gentle sway", "tender romantic vocal"),
    "modernGhazal": ("modern ghazal, mellow", "piano, soft synth pads, acoustic guitar, light tabla", "gentle groove", "smooth intimate vocal"),
    "sufiGhazal": ("sufi ghazal", "harmonium, dholak, tabla, hand claps", "steady swaying groove", "soulful devotional vocal"),
    "qawwali": ("qawwali, rousing", "harmonium, dholak, tabla, group hand claps", "rhythmic hand claps, builds in intensity", "powerful full-throated devotional lead vocal with chorus responses"),
    "sufiRock": ("sufi rock, high energy", "distorted electric guitars, live drums, harmonium", "driving rock beat, hard-hitting drums", "soaring powerful soulful vocal"),
    "bhangra": ("Punjabi bhangra", "dhol, tumbi, hand claps", None, "high-energy folk vocal"),
    "punjabiPop": ("Punjabi pop, upbeat", "tumbi hook, dhol, 808 bass, crisp drums", "bouncy danceable groove", "confident catchy Punjabi vocal"),
    "garba": ("Gujarati garba folk dance, festive and lively", "dhol, dholak, hand claps, shehnai", "energetic circular dance rhythm", "festive group vocal"),
    "rajasthaniFolk": ("Rajasthani folk", "sarangi, dholak, khartal, morchang", "lively folk rhythm", "earthy full-throated folk vocal"),
    "baul": ("Bengali baul folk", "ektara, dotara, khol, flute", "swaying rustic rhythm", "free heartfelt folk vocal"),
    "indieFolk": ("indie folk", "acoustic guitar, banjo, soft drums", "organic warm sound", "warm intimate vocal"),
    "hindustani": ("Hindustani classical", "tanpura, tabla, harmonium, sarangi", "raga-based", "classical vocal with ornaments and taans"),
    "thumri": ("thumri, semi-classical, slow and lilting", "harmonium, tabla, sarangi", None, "expressive romantic vocal with graceful ornaments"),
    "bhajan": ("bhajan, Hindu devotional song", "harmonium, tabla, manjira, flute", "peaceful steady rhythm", "peaceful devotional vocal"),
    "indianFusion": ("Indian classical fusion", "sitar, tabla, electric bass, synth pads", "groovy rhythm", "expressive vocal with Indian ornaments"),
    "softRock": ("soft rock", "clean electric guitar, piano, gentle drums", "steady mid-tempo groove", "warm vocal"),
    "rock": ("rock, high energy", "distorted electric guitars, bass guitar, live drums", "driving guitar riffs, hard-hitting drums, loud and powerful", "powerful belted rock vocal"),
    "acoustic": ("acoustic", "fingerpicked guitar, soft percussion", "warm natural sound", "intimate vocal"),
    "country": ("country", "acoustic guitar, steel guitar, fiddle", "steady country groove", "storytelling country vocal"),
    "blues": ("blues", "electric guitar, harmonica, organ", "shuffle groove", "raw soulful vocal"),
    "lofi": ("lo-fi, mellow beat", "warm keys", "dusty laid-back drums, vinyl texture", "soft relaxed vocal"),
    "rnb": ("R&B, smooth groove", "electric piano, deep bass", "laid-back groove", "silky soulful vocal"),
    "hipHop": ("hip-hop", "808 bass, crisp drums", "hard-hitting head-nodding beat", "rhythmic rap vocal, sung hook"),
    "jazz": ("jazz, smooth swing feel", "piano, double bass, brushed drums, saxophone", None, "smooth vocal"),
    "reggae": ("reggae", "offbeat guitar skank, deep bass, organ", "one-drop rhythm", "laid-back vocal"),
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


def genre_words(genre: str) -> tuple[str, Optional[str], Optional[str], str]:
    """genreWords() of acestep.ts: a genre no longer offered gets its name and a plain vocal."""
    return GENRE_CAPTION.get(genre, (genre, None, None, "expressive lead vocal"))


def genre_caption(genre: str) -> str:
    """The genre part of SongMate's caption with the genre's default instruments."""
    style, instruments, groove, _ = genre_words(genre)
    return ", ".join(p for p in (style, instruments, groove) if p)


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
    """Who sings, after the genre's vocal words: SongMate's duet words, else the singer's gender."""
    v = (vocal or "").lower()
    if v == "duet":
        return "male and female duet vocals, alternating lines"  # caption() in acestep.ts
    if v in ("male", "female"):
        return f"{v} lead vocal"
    return ""


def era_words(era: Optional[str], genre: str) -> str:
    """"2010s sound"; nothing when the genre's style already names a decade."""
    e = (era or "").strip()
    if not re.fullmatch(r"(19|20)\d0s", e):
        return ""
    style = genre_words(genre)[0]
    if re.search(r"\d0s", style):
        return ""
    return f"{e} sound"


def caption(genre: str, language: Optional[str], vocal: Optional[str], era: Optional[str], with_era: bool = True) -> str:
    """Caption for one training song: genre, rhythm, the genre's vocal, who sings, era, then the lyrics' language."""
    rhythm = song_rhythm(genre)
    parts = [
        genre_caption(genre),
        RHYTHM_STYLE[rhythm][0] if rhythm else "",
        genre_words(genre)[3],
        voice_words(vocal),
        era_words(era, genre) if with_era else "",
    ]
    return ", ".join(p for p in parts if p) + language_words(language)
