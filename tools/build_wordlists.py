#!/usr/bin/env python3
"""Turn raw word lists into small prefix shards served by GitHub Pages.

Each language ends up as wordlists/<lang>/index.json (the list of shard
prefixes) plus one <hex-of-prefix>.txt per shard. When a word is challenged,
the browser fetches only the shard whose prefix is the longest one matching
the word, so even the 3M-word Polish list costs a few KB per challenge.

Words are normalised to the game's tile alphabet: accents that the
language's word game ignores are stripped (Spanish á→a but ñ stays,
French é→e, German ß→ss but ä/ö/ü stay, Polish keeps all its letters).
"""
import json
import shutil
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "tools" / "sources"
OUT = ROOT / "wordlists"
SHARD_LIMIT = 120_000  # bytes; bigger shards are split by one more letter
MAX_PREFIX = 6

LATIN = set("abcdefghijklmnopqrstuvwxyz")

LANGS = {
    "en": {"sources": ["lb_en.txt", "enable.txt"], "alphabet": LATIN, "keep": ""},
    "es": {"sources": ["lb_es.txt"], "alphabet": LATIN | {"ñ"}, "keep": "ñ"},
    "pl": {"sources": ["sjp_pl.txt"], "alphabet": LATIN | set("ąćęłńóśźż"), "keep": "ąćęłńóśźż"},
    "de": {"sources": ["lb_de.txt"], "alphabet": LATIN | set("äöü"), "keep": "äöü"},
    "fr": {"sources": ["lb_fr.txt"], "alphabet": LATIN, "keep": ""},
}

SPECIAL = {"ß": "ss", "œ": "oe", "æ": "ae"}


def normalise(word: str, keep: str) -> str:
    out = []
    for ch in word.strip().lower():
        if ch in keep:
            out.append(ch)
        elif ch in SPECIAL:
            out.append(SPECIAL[ch])
        else:
            # strip combining accents: é -> e, ü -> u (unless kept above)
            base = unicodedata.normalize("NFD", ch)[0]
            out.append(base)
    return "".join(out)


def shard(prefix: str, words: list[str], emit) -> None:
    size = sum(len(w.encode()) + 1 for w in words)
    if size <= SHARD_LIMIT or len(prefix) >= MAX_PREFIX:
        emit(prefix, words)
        return
    exact = [w for w in words if w == prefix]
    if exact:
        emit(prefix, exact)
    groups: dict[str, list[str]] = {}
    for w in words:
        if len(w) > len(prefix):
            groups.setdefault(w[: len(prefix) + 1], []).append(w)
    for p in sorted(groups):
        shard(p, groups[p], emit)


def build(lang: str, cfg: dict) -> None:
    words: set[str] = set()
    for name in cfg["sources"]:
        for line in (SRC / name).read_text(encoding="utf-8").splitlines():
            w = normalise(line, cfg["keep"])
            if len(w) >= 2 and set(w) <= cfg["alphabet"]:
                words.add(w)
    dest = OUT / lang
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True)

    keys: list[str] = []

    def emit(prefix: str, ws: list[str]) -> None:
        keys.append(prefix)
        (dest / f"{prefix.encode().hex()}.txt").write_text("\n".join(sorted(ws)) + "\n", encoding="utf-8")

    by_first: dict[str, list[str]] = {}
    for w in words:
        by_first.setdefault(w[0], []).append(w)
    for p in sorted(by_first):
        shard(p, by_first[p], emit)

    (dest / "index.json").write_text(
        json.dumps({"count": len(words), "shards": keys}, ensure_ascii=False), encoding="utf-8"
    )
    print(f"{lang}: {len(words):>9,} words in {len(keys):>5} shards")


if __name__ == "__main__":
    for lang, cfg in LANGS.items():
        build(lang, cfg)
