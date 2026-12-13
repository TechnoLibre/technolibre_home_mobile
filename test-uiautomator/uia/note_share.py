"""The share sheet of a note (NoteShareSheetComponent), as uiautomator and the DOM read see it.

Labels are the French texts of ``src/i18n/fr.ts``, key in the comment.
The sheet is fixed at the bottom of the window, over the app's
navigation bar, and aria-modal: a DOM read leaves the rest of the page
out, a uiautomator dump keeps it. Its buttons are tapped where the dump
shows them (tap_shown), without scrolling.

Its boxes and radios are ``<label>``s wrapping their input: the input is
a CheckBox or RadioButton node with no text, its label the TextView right
after it. Their state is read only from a DOM read, which exposes it;
a uiautomator dump gives none (checked_choice returns None).

The pure functions (sheet_shown, missing_labels, checked_choice,
entry_field) take a dump and return data; the others drive the phone.
A choice the scenario changes (choose) is stored by the app at once.
Nothing here deletes a note: the scenario that created one deletes it
with nfc.delete_own_note.
"""

from __future__ import annotations

import time

from . import app
from .device import Device
from .errors import UiError, UiTimeout
from .lang import tr
from .nodes import Node, find_all

# ── Labels (src/i18n/fr.ts) ──────────────────────────────────────────────

OPTIONS_ID = "note__control__option"  # NoteTopControlsComponent, aria.note_options « Options de la note »
SHARE_ID = "note__control__share"  # shown while the note's options are open, button.share
ADD_TEXT_ID = "note__control__text"  # NoteBottomControlsComponent, button.add_text « Ajouter du texte »
ENTRIES_ID = "note__draggables"  # NoteContentComponent: the entries, after the title field

ALL = "Tout"  # note_share.all
HEADER = "Titre et étiquettes"  # note_share.header, then " — <title>"
OPTIONS = (  # note_share.option.*, in the sheet's order; the Odoo link only for a linked note
    "Étiquettes",
    "Lien carte pour une position",
    "Transcriptions (audio, vidéo)",
    "Traductions",
)
FORMAT_TEXT = "Texte simple"  # note_share.format.text
FORMAT_MARKDOWN = "Markdown"  # note_share.format.markdown
FORMATS = (FORMAT_TEXT, FORMAT_MARKDOWN)
MODE_FILES = "Texte et fichiers"  # note_share.mode.files
MODE_ZIP = "Archive .zip"  # note_share.mode.zip
MODES = (MODE_FILES, MODE_ZIP)
SHARE = "Partager"  # note_share.share
COPY = "Copier"  # note_share.copy
PRINT = "Imprimer / PDF"  # note_share.print
TO_QR = "En QR"  # note_share.to_qr
ACTIONS = (SHARE, COPY, PRINT, TO_QR)
CLOSE = "Fermer"  # button.close, the sheet's last button

#: Seconds the sheet is waited for once « Partager » of the note is tapped (it resolves the note's media first).
OPEN_TIMEOUT = 15.0


# ── Pure helpers ─────────────────────────────────────────────────────────


def _button(nodes: list[Node], label: str) -> Node | None:
    """The last visible Button reading label: the sheet comes after the page in document order."""
    found = [n for n in find_all(nodes, text=label, class_name="Button") if n.visible]
    return found[-1] if found else None


def sheet_shown(nodes: list[Node]) -> bool:
    """Whether the dump shows the note's share sheet: its « Imprimer / PDF » and « Fermer » buttons."""
    return _button(nodes, PRINT) is not None and _button(nodes, CLOSE) is not None


def missing_labels(nodes: list[Node], title: str, entry_text: str) -> list[str]:
    """The labels the sheet of a note titled title, holding one text entry entry_text, lacks; [] when complete.

    Looked for: « Tout », the header row and its title, the entry, the
    options, both formats, both modes, the four actions and « Fermer ».
    """
    texts = {n.text.strip() for n in nodes if n.text}
    wanted = [ALL, HEADER, title, entry_text, *OPTIONS, *FORMATS, *MODES]
    missing = [label for label in wanted if label not in texts]
    missing += [label for label in (*ACTIONS, CLOSE) if _button(nodes, label) is None]
    return missing


def checked_choice(nodes: list[Node], choices: tuple[str, ...]) -> str | None:
    """The one of choices whose radio, the node right before its label, reads checked; None when unknown.

    None when a label or its radio is missing, when the dump exposes no
    state (a uiautomator dump: the radio is not checkable), or when not
    exactly one reads checked.
    """
    on = []
    for label in choices:
        heads = [n for n in nodes if n.text.strip() == label]
        if not heads or heads[0].index == 0:
            return None
        radio = nodes[heads[0].index - 1]
        if not radio.class_name.endswith("RadioButton") or not radio.checkable:
            return None
        if radio.checked:
            on.append(label)
    return on[0] if len(on) == 1 else None


def entry_field(nodes: list[Node]) -> Node | None:
    """The field of the last entry of the open note: the last EditText after ENTRIES_ID, or None."""
    heads = find_all(nodes, resource_id=ENTRIES_ID)
    if not heads:
        return None
    fields = [n for n in nodes[heads[0].index + 1 :] if n.class_name.endswith("EditText")]
    return fields[-1] if fields else None


# ── On the phone ─────────────────────────────────────────────────────────


def tap_shown(d: Device, label: str, nodes: list[Node] | None = None) -> None:
    """Taps the sheet's visible button reading label where the dump shows it; UiError without one."""
    button = _button(d.dump() if nodes is None else nodes, label)
    if button is None:
        raise UiError(tr(f"bouton « {label} » absent de la feuille", f"button « {label} » missing from the sheet"))
    d.tap(button)


def choose(d: Device, label: str, choices: tuple[str, ...]) -> None:
    """Taps the radio of label (the node before its label) and reads until it is the checked one of choices.

    UiError when the dump does not show label's radio, UiTimeout when the
    state does not follow within 5 seconds (a dump that exposes no state
    never does).
    """
    nodes = d.dump()
    heads = [n for n in nodes if n.text.strip() == label and n.visible]
    radio = nodes[heads[0].index - 1] if heads and heads[0].index else None
    if radio is None or not radio.class_name.endswith("RadioButton"):
        raise UiError(tr(f"choix « {label} » absent de la feuille", f"choice « {label} » missing from the sheet"))
    d.tap(radio)
    deadline = time.monotonic() + 5
    while checked_choice(d.dump(), choices) != label:
        if time.monotonic() > deadline:
            raise UiTimeout(tr(f"« {label} » ne se coche pas", f"« {label} » does not tick"))
        time.sleep(0.3)


def add_text_entry(d: Device, text: str) -> None:
    """In the open note: « Ajouter du texte », then text (ASCII) typed into the new entry and read back."""
    app.tap_in_view(d, resource_id=ADD_TEXT_ID)
    d.tap(_wait_entry(d))
    d.type_checked(text, entry_field)
    d.hide_keyboard()


def _wait_entry(d: Device, timeout: float = 10) -> Node:
    """The new entry's field, read until a dump holds it; UiTimeout after timeout seconds."""
    deadline = time.monotonic() + timeout
    while True:
        node = entry_field(d.dump())
        if node is not None:
            return node
        if time.monotonic() > deadline:
            raise UiTimeout(tr("entrée texte absente", "text entry missing"))
        time.sleep(0.3)


def open_sheet(d: Device) -> list[Node]:
    """In the open note: « Options de la note », its « Partager », until the sheet shows; returns its dump.

    The options stay open once the sheet closes, so « Partager » is
    looked for before « Options de la note » is tapped.
    """
    if not find_all(d.dump(), resource_id=SHARE_ID):
        app.tap_in_view(d, resource_id=OPTIONS_ID)
        d.wait_for(timeout=10, resource_id=SHARE_ID)
    app.tap_in_view(d, resource_id=SHARE_ID)
    return wait_sheet(d, True, OPEN_TIMEOUT)


def wait_sheet(d: Device, shown: bool, timeout: float = 10) -> list[Node]:
    """Reads until the sheet shows (shown) or is gone; returns that dump, UiTimeout after timeout seconds."""
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        if sheet_shown(nodes) == shown:
            return nodes
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr("feuille de partage absente", "share sheet missing")
                if shown
                else tr("feuille de partage encore ouverte", "share sheet still open")
            )
        time.sleep(0.3)


def close_sheet(d: Device) -> list[Node]:
    """« Fermer », until the sheet is gone; returns the note's dump."""
    tap_shown(d, CLOSE)
    return wait_sheet(d, False)
