"""Options › Apparence as uiautomator sees it: the theme and font radiogroups.

Labels are the French texts of ``src/i18n/fr.ts``, key in the comment; the
section is ``src/components/options/graphic/options_graphic_component.ts``,
a fold of the Options page whose header reads « Apparence ». Each theme and
each font is a ``<button role=radio>``: a theme's icon is aria-hidden, so
its accessible name is its label; a reading font's name is its label then
the line naming the readers it serves (« Basse vision »…). A dump lists the
whole open section, under the screen as well.

Some WebViews expose no checked state through accessibility: the choice
checked is then read in the DOM (``webview.choice_index``), where a
theme's text is its icon followed by its label, on a debug APK only.

The pure functions (``choice_label``, ``find_choice``, ``checked_key``,
``missing_choices``, ``theme_dom_text``) take a dump or data and return
data; the others drive the phone.
"""

from __future__ import annotations

import re
import time

from . import app, options, webview
from .device import Device
from .errors import UiError, UiTimeout
from .lang import tr
from .nodes import Node

# ── Labels (src/i18n/fr.ts, options_graphic_component.ts) ────────────────

HEADER = "Apparence"  # button.appearance: the fold's title
SEARCH = "Apparence"  # typed into the Options search, ASCII: leaves the one row
THEME_GROUP = "Thème"  # label.theme: the themes' radiogroup aria-label
FONT_GROUP = "Police"  # label.font: the fonts' radiogroup aria-label

#: key → (icon, label), in THEME_OPTIONS order; labels color_theme.*.
THEMES: dict[str, tuple[str, str]] = {
    "light": ("☀️", "Clair"),
    "light-warm": ("🌅", "Coloré"),
    "light-sepia": ("📜", "Sépia"),
    "light-contrast": ("🔲", "Clair contraste élevé"),
    "dark-grey": ("🌆", "Anthracite"),
    "dark": ("🌙", "Nuit"),
    "dark-navy": ("🌌", "Bleu nuit"),
    "dark-oled": ("🌑", "Noir OLED"),
}
#: The themes that came with the reading fonts, which the scenario switches to.
NEW_THEMES = ("light-sepia", "light-contrast", "dark-oled", "dark-navy")

#: key → label, in FONT_LABELS order; labels font.*.
FONTS: dict[str, str] = {
    "sans": "Sans",
    "serif": "Sérif",
    "mono": "Mono",
    "atkinson": "Atkinson Hyperlegible",
    "opendyslexic": "OpenDyslexic",
    "lexend": "Lexend",
}
#: key → the line under a reading font's name; font_hint.*.
FONT_HINTS: dict[str, str] = {
    "atkinson": "Basse vision",
    "opendyslexic": "Dyslexie",
    "lexend": "Fluidité de lecture",
}
NEW_FONTS = ("atkinson", "opendyslexic", "lexend")

#: Seconds a change of the section (open, a choice) is waited for.
SETTLE = 10.0

_LEADING_SYMBOLS = re.compile(r"^[^\w«]+")


# ── Pure helpers ─────────────────────────────────────────────────────────


def choice_label(node: Node) -> str:
    """The node's label, whitespace collapsed, without a leading icon a WebView may expose."""
    return _LEADING_SYMBOLS.sub("", " ".join(node.label.split()))


def _names(label: str, hint: str | None) -> set[str]:
    """The accessible names a choice may read: its label, then its hint with or without a space."""
    return {label} if hint is None else {label, f"{label} {hint}", f"{label}{hint}"}


def find_choice(nodes: list[Node], label: str, hint: str | None = None) -> Node | None:
    """The first node whose name is the choice label (with its hint): « Clair » never matches « Clair contraste élevé »."""
    names = _names(label, hint)
    return next((n for n in nodes if choice_label(n) in names), None)


def theme_choices() -> dict[str, tuple[str, str | None]]:
    """key → (label, hint) of every theme; a theme has no hint."""
    return {k: (label, None) for k, (_icon, label) in THEMES.items()}


def font_choices() -> dict[str, tuple[str, str | None]]:
    """key → (label, hint) of every font."""
    return {k: (label, FONT_HINTS.get(k)) for k, label in FONTS.items()}


def missing_choices(nodes: list[Node], choices: dict[str, tuple[str, str | None]]) -> list[str]:
    """The keys of choices that no node of the dump names."""
    return [k for k, (label, hint) in choices.items() if find_choice(nodes, label, hint) is None]


def checked_key(nodes: list[Node], choices: dict[str, tuple[str, str | None]]) -> str | None:
    """The one choice whose node reads checked; None when none or several do (state not exposed)."""
    on = [k for k, (label, hint) in choices.items() if (n := find_choice(nodes, label, hint)) is not None and n.checked]
    return on[0] if len(on) == 1 else None


def theme_dom_text(key: str) -> str:
    """A theme button's DOM text: its icon then its label, the two spans side by side."""
    icon, label = THEMES[key]
    return icon + label


# ── Phone ────────────────────────────────────────────────────────────────


def _wait(d: Device, ready, what: tuple[str, str]) -> list[Node]:
    """Dumps until ready(nodes) holds; UiTimeout naming what after SETTLE seconds."""
    deadline = time.monotonic() + SETTLE
    while True:
        nodes = d.dump()
        if ready(nodes):
            return nodes
        if time.monotonic() > deadline:
            raise UiTimeout(tr(f"{what[0]} après {SETTLE:.0f}s", f"{what[1]} after {SETTLE:.0f}s"))
        time.sleep(0.3)


def open_section(d: Device) -> list[Node]:
    """From anywhere: Options searched for « Apparence », the fold opened; returns a dump listing its choices.

    The fold is touched once, and once more when the themes still do not
    show (it was open, the touch folded it).
    """
    options.open_page(d, app.reset_to_home(d))
    options.search(d, SEARCH)
    last = THEMES["dark-oled"][1]
    for _ in range(2):
        app.tap_in_view(d, regex=re.compile("^" + re.escape(HEADER)))
        try:
            return _wait(
                d,
                lambda nodes: find_choice(nodes, last) is not None,
                ("les thèmes ne s'affichent pas", "the themes do not show"),
            )
        except UiTimeout:
            continue
    raise UiError(tr(f"« {HEADER} » ne s'ouvre pas", f"« {HEADER} » does not open"))


def read_theme(d: Device, nodes: list[Node]) -> str | None:
    """The theme checked: as the dump reads it, else as the DOM holds it; None when neither answers."""
    key = checked_key(nodes, theme_choices())
    if key is not None:
        return key
    keys = list(THEMES)
    index = webview.choice_index(d, THEME_GROUP, [theme_dom_text(k) for k in keys])
    return keys[index] if index is not None else None


def read_font(d: Device, nodes: list[Node]) -> str | None:
    """The font checked: as the dump reads it, else as the DOM holds it; None when neither answers."""
    key = checked_key(nodes, font_choices())
    if key is not None:
        return key
    keys = list(FONTS)
    index = webview.choice_index(d, FONT_GROUP, [FONTS[k] for k in keys])
    return keys[index] if index is not None else None


def choose(d: Device, label: str, hint: str | None, read, key: str) -> list[Node]:
    """Touches the choice named label (and hint); returns the dump once read(d, nodes) answers key."""
    names = sorted(_names(label, hint), key=len, reverse=True)
    pattern = re.compile(r"^\W*(" + "|".join(re.escape(n) for n in names) + r")$")
    app.tap_in_view(d, regex=pattern)
    return _wait(
        d,
        lambda nodes: read(d, nodes) == key,
        (f"« {label} » ne se coche pas", f"« {label} » does not get checked"),
    )


def choose_theme(d: Device, key: str) -> list[Node]:
    """Touches the theme key; returns the dump once it reads checked."""
    return choose(d, THEMES[key][1], None, read_theme, key)


def choose_font(d: Device, key: str) -> list[Node]:
    """Touches the font key; returns the dump once it reads checked."""
    return choose(d, FONTS[key], FONT_HINTS.get(key), read_font, key)
