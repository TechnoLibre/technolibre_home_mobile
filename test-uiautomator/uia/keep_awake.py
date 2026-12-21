"""The « Empêcher la mise en veille » box of Options › Mise en veille, and the window flag it drives.

The box (``src/components/options/keep_awake/options_keep_awake_component.ts``)
sets FLAG_KEEP_SCREEN_ON on the app's window through KeepAwakePlugin;
``dumpsys window windows`` lists that window's flags (keep_screen_on).
The row is the ``<li id="keep-awake">``, collapsed until its header is
touched; once open, the screen-on box comes first, then the Stream Deck
one.

The box is a ``<label>`` wrapping its checkbox: a uiautomator dump gives
the CheckBox no text and no state (``checkable="false"``), only a DOM read
of a debug build exposes it (see domdump). box_checked returns None when
the state cannot be read.

The pure functions (keep_screen_on, screen_on_box, box_checked,
section_header) take a dump or a text and return data; the others drive
the phone. tap_box changes the stored choice; nothing here touches the
Stream Deck box.
"""

from __future__ import annotations

import re
import time

from . import app, options
from .device import PACKAGE, Device
from .errors import UiError, UiTimeout
from .lang import tr
from .nodes import Node, find_all

# ── Labels (src/i18n/fr.ts, en.ts) ───────────────────────────────────────

#: sleep.screen_on, the box's label, French then English.
BOX_LABELS = ("Empêcher la mise en veille", "Prevent sleep")
#: section.sleep, the row's title in its header, French then English.
SECTION_TITLES = ("Mise en veille", "Sleep")
#: A query the Options search answers with the row (its keyword « écran allumé »).
SEARCH = "ecran"

#: WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON, for flags printed in hexadecimal.
FLAG_KEEP_SCREEN_ON = 0x80
#: Seconds a box and the window flag are given to agree after a touch.
AGREE = 2.0

# The head line of a window block: « Window #6 Window{5c3e7a1 u0 <package>/<activity>}: ».
_WINDOW_HEAD = re.compile(r"^\s*Window #\d+ Window\{[^}]*\}:?\s*$", re.MULTILINE)
# The public flags, « fl=NAME NAME… » or « fl=#81810180 »; pfl=, sysuifl=… are other fields.
_FLAGS = re.compile(r"(?<![A-Za-z])fl=([^\n]*)")
_HEX = re.compile(r"(?:#|0x)([0-9a-fA-F]+)$")


# ── Pure helpers ─────────────────────────────────────────────────────────


def keep_screen_on(dumpsys: str, package: str = PACKAGE) -> bool | None:
    """Whether the window of package carries KEEP_SCREEN_ON in its fl= flags; None when no window of it is listed.

    The window is the first activity window of package that the text
    lists (``Window{… <package>/<activity>}``), the top-most one in
    ``dumpsys window windows``. Its flags read as names (Android 10 and
    later) or as one hexadecimal number (``fl=#…``, earlier versions); a
    block without fl= carries none.
    """
    heads = list(_WINDOW_HEAD.finditer(dumpsys))
    for i, head in enumerate(heads):
        if f" {package}/" not in head.group(0):
            continue
        end = heads[i + 1].start() if i + 1 < len(heads) else len(dumpsys)
        found = _FLAGS.search(dumpsys, head.end(), end)
        if found is None:
            return False
        words = found.group(1).split()
        number = _HEX.match(words[0]) if words else None
        if number is not None:
            return bool(int(number.group(1), 16) & FLAG_KEEP_SCREEN_ON)
        return "KEEP_SCREEN_ON" in words
    return None


def _row(nodes: list[Node]) -> list[Node]:
    """The nodes of the keep-awake row, in document order; [] when the row is not in the dump."""
    found = find_all(nodes, resource_id=options.ROW_KEEP_AWAKE)
    return options.descendants(nodes, found[0]) if found else []


def screen_on_box(nodes: list[Node]) -> Node | None:
    """The screen-on CheckBox of the open row: the one its label names, else the row's first; None while closed."""
    boxes = [n for n in _row(nodes) if n.class_name.endswith("CheckBox")]
    named = [n for n in boxes if n.label.strip() in BOX_LABELS]
    return (named or boxes or [None])[0]


def box_checked(nodes: list[Node]) -> bool | None:
    """Whether the screen-on box is ticked; None without the box or when the dump exposes no state."""
    node = screen_on_box(nodes)
    if node is None or not node.checkable:
        return None
    return node.checked


def section_header(nodes: list[Node]) -> Node | None:
    """The row's header, the button whose text holds the section title (the star has a content-desc only)."""
    for n in _row(nodes):
        if n.class_name.endswith("Button") and any(t in n.text for t in SECTION_TITLES):
            return n
    return None


# ── Phone ────────────────────────────────────────────────────────────────


def window_flag(d: Device) -> bool | None:
    """keep_screen_on of the phone's ``dumpsys window windows``."""
    return keep_screen_on(d.shell("dumpsys", "window", "windows"))


def open_row(d: Device) -> list[Node]:
    """From anywhere: Options, the search narrowed to the row, the row open; returns the dump showing its box."""
    options.open_page(d, app.reset_to_home(d))
    nodes = options.search(d, SEARCH)
    if screen_on_box(nodes) is not None:
        return nodes
    header = section_header(nodes)
    if header is None:
        raise UiError(tr("ligne « Mise en veille » introuvable", "row « Mise en veille » not found"))
    app.tap_in_view(d, nodes=nodes, text=header.text, class_name="Button")
    deadline = time.monotonic() + options.SETTLE
    while True:
        nodes = d.dump()
        if screen_on_box(nodes) is not None:
            return nodes
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(
                    f"la ligne « Mise en veille » ne s'ouvre pas après {options.SETTLE:.0f}s",
                    f"the row « Mise en veille » does not open after {options.SETTLE:.0f}s",
                )
            )
        time.sleep(0.3)


def tap_box(d: Device, nodes: list[Node]) -> None:
    """Touches the screen-on box shown in nodes, brought into view first."""
    node = screen_on_box(nodes)
    if node is None:
        raise UiError(tr("case « Empêcher la mise en veille » absente", "box « Empêcher la mise en veille » missing"))
    if node.label:
        app.tap_in_view(d, nodes=nodes, text=node.text or None, desc=node.content_desc or None, class_name="CheckBox")
    else:
        app.tap_in_view(d, nodes=nodes, class_name="CheckBox")


def wait_agree(d: Device, expected: bool | None = None, timeout: float = AGREE) -> bool:
    """Reads the box and the window flag until they agree (and equal expected when given); returns that state.

    One read at least, then until timeout seconds have passed; UiError
    naming both when they still differ. None from the box (no state in
    the dump) or from the flag (no window of the app) never agrees.
    """
    deadline = time.monotonic() + timeout
    while True:
        box = box_checked(d.dump())
        flag = window_flag(d)
        if box is not None and box == flag and (expected is None or box == expected):
            return box
        if time.monotonic() > deadline:
            raise UiError(
                tr(
                    f"case {box}, drapeau d'écran {flag}, attendu {expected} après {timeout:.0f}s",
                    f"box {box}, screen flag {flag}, expected {expected} after {timeout:.0f}s",
                )
            )
        time.sleep(0.2)
