"""The one language of every message the runner and the scenarios print.

``UIA_LANG`` picks it: ``fr`` (the default) or ``en``. A locale such as
``en_CA`` or ``fr-CA`` counts by its first two letters; an empty or
unknown value means French. Until set_lang is called, current() reads
``UIA_LANG`` from the environment; run.py calls set_lang with the value
of load_config, so the configuration file counts too, the environment
winning over it like for every UIA_* key.

A message is written once in each language, ``tr("…", "…")``, at the
moment it is printed or raised: a module constant holds the pair as a
tuple, resolved by ``tr(*PAIR)``, so it follows a language set after the
import. The texts the scenarios look for on the screen are the app's own
strings: they are never translated here.
"""

from __future__ import annotations

import os

LANGS = ("fr", "en")
DEFAULT = "fr"

_current: str | None = None


def normalize(value: str | None) -> str:
    """The language a UIA_LANG value names: its first two letters when they are in LANGS, else DEFAULT."""
    code = (value or "").strip().lower()[:2]
    return code if code in LANGS else DEFAULT


def set_lang(value: str | None) -> str:
    """Fixes the language of the following messages to normalize(value) and returns it."""
    global _current
    _current = normalize(value)
    return _current


def reset() -> None:
    """Forgets set_lang: current() reads UIA_LANG from the environment again."""
    global _current
    _current = None


def current() -> str:
    """The language set by set_lang, else the one UIA_LANG names in the environment."""
    return _current if _current is not None else normalize(os.environ.get("UIA_LANG"))


def tr(fr: str, en: str) -> str:
    """fr or en, after the current language."""
    return en if current() == "en" else fr
