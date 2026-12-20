"""What a pull from Odoo shows, as uiautomator and the DOM read see it.

Labels are the French texts of ``src/i18n/fr.ts``, key in the comment.

- The open note: a pull taken while it is open shows, above its title, a
  ``role="status"`` banner « Mis à jour depuis Odoo : <summary> » followed
  by its buttons « Voir », « Annuler » and ✕ « Fermer » (NoteComponent,
  for PULLED_BANNER_MS, 10 s; « Annuler » only for a pull taken while
  open; ✕ closes the banner at once).
- The note list: a note a pull changed and not opened since carries the
  « Mis à jour » badge, which its open button's aria-label repeats as
  « Ouvrir la note : <title>, mise à jour depuis Odoo, pas encore
  ouverte » (NoteListItemComponent).
- The root: a full sync that changed notes says « N notes mises à jour
  depuis Odoo » for 8 s (RootComponent).
- The note's ⋯ beside ⟳ opens « Synchro de cette note », whose
  « Ramener depuis Odoo » pulls without sending anything and writes its
  result in the sheet (NoteSyncSheetComponent).

The pure functions (banner_text, banner_actions, banner_closable,
listed_titles, badged_titles, run_count, pull_result) take a dump and
return data; the others drive the phone. Nothing here sends to a server: the pull reads.
"""

from __future__ import annotations

import re
import time

from . import app
from .device import Device
from .errors import UiError, UiTimeout
from .lang import tr
from .nodes import Node

# ── Labels (src/i18n/fr.ts) ──────────────────────────────────────────────

BANNER_PREFIX = "Mis à jour depuis Odoo : "  # note_pulled.banner, then the summary
SEE = "Voir"  # note_pulled.see
UNDO = "Annuler"  # note_pulled.undo
#: The banner's ✕: its text is « ✕ », this is its aria-label, read as the content-desc.
CLOSE = "Fermer"  # button.close
BADGE = "Mis à jour"  # note_pulled.badge
BADGE_ARIA = "mise à jour depuis Odoo, pas encore ouverte"  # note_pulled.badge_aria
#: note_pulled.run_one « 1 note mise à jour depuis Odoo », run_other « {count} notes mises à jour depuis Odoo ».
RUN_RE = re.compile(r"^(\d+) notes? mises? à jour depuis Odoo$")
#: aria.open_note_named « Ouvrir la note : {title} », then « , » and BADGE_ARIA for a badged note.
_OPEN_PREFIX = app.OPEN_NOTE_DESC.split("{title}", 1)[0]
_BADGE_SUFFIX = f", {BADGE_ARIA}"

#: The ⋯ beside ⟳: note_sync.more as its aria-label; a DOM read gives it as text (aria-haspopup).
SYNC_MORE_RE = re.compile(r"^(?:⋯|Options de synchro de cette note)$")
#: note_sync.pull, then its hint note_sync.pull_hint in the same button.
PULL_RE = re.compile(r"^\s*Ramener depuis Odoo")
PULLED_RE = re.compile(r"^Note mise à jour depuis \d+ enregistrement")  # note_sync.pulled
PULL_NOTHING = "Rien de nouveau dans Odoo"  # note_sync.pull_nothing
PULL_OFFLINE = "Serveur injoignable : rien n'a été ramené"  # note_sync.pull_offline

#: Seconds a pull is waited for once « Ramener depuis Odoo » is tapped.
PULL_TIMEOUT = 60.0
#: Seconds the banner is waited for: under PULLED_BANNER_MS, so a banner read late still shows.
BANNER_TIMEOUT = 8.0


# ── Pure helpers ─────────────────────────────────────────────────────────


def _banner(nodes: list[Node]) -> Node | None:
    found = [n for n in nodes if n.text.strip().startswith(BANNER_PREFIX)]
    return found[0] if found else None


def banner_text(nodes: list[Node]) -> str | None:
    """The text of the pull banner (« Mis à jour depuis Odoo : … »), or None when the dump shows none."""
    node = _banner(nodes)
    return node.text.strip() if node is not None else None


def _banner_buttons(nodes: list[Node]) -> list[Node]:
    """The buttons right after the banner's text, [] without a banner.

    They are the labelled nodes that follow the banner up to the first
    labelled node that is not a Button: a button further down the page is
    another's.
    """
    node = _banner(nodes)
    if node is None:
        return []
    buttons = []
    for follower in nodes[node.index + 1 :]:
        if not follower.label.strip():
            continue
        if not follower.class_name.endswith("Button"):
            break
        buttons.append(follower)
    return buttons


def banner_actions(nodes: list[Node]) -> tuple[bool, bool]:
    """(« Voir » shown, « Annuler » shown) among the banner's buttons; (False, False) without a banner."""
    labels = {b.label.strip() for b in _banner_buttons(nodes)}
    return SEE in labels, UNDO in labels


def banner_closable(nodes: list[Node]) -> bool:
    """Whether one of the banner's buttons is its ✕, named CLOSE by its content-desc; False without a banner."""
    return any(b.content_desc.strip() == CLOSE for b in _banner_buttons(nodes))


def listed_titles(nodes: list[Node]) -> list[str]:
    """The titles of the notes the list's open buttons name, badged or not, in document order."""
    titles = []
    for n in nodes:
        desc = n.content_desc
        if not desc.startswith(_OPEN_PREFIX):
            continue
        title = desc[len(_OPEN_PREFIX) :].removesuffix(_BADGE_SUFFIX)
        if title not in titles:
            titles.append(title)
    return titles


def badged_titles(nodes: list[Node]) -> list[str]:
    """The titles of the notes the list badges « Mis à jour », read from their open buttons' aria-label."""
    titles = []
    for n in nodes:
        desc = n.content_desc
        if desc.startswith(_OPEN_PREFIX) and desc.endswith(_BADGE_SUFFIX):
            title = desc[len(_OPEN_PREFIX) : -len(_BADGE_SUFFIX)]
            if title not in titles:
                titles.append(title)
    return titles


def run_count(nodes: list[Node]) -> int | None:
    """N of the run message « N notes mises à jour depuis Odoo », or None when the dump shows none."""
    for n in nodes:
        m = RUN_RE.match(n.text.strip())
        if m:
            return int(m.group(1))
    return None


def pull_result(nodes: list[Node]) -> str | None:
    """The sheet's result once a pull has ended (pulled, nothing new or unreachable), or None before."""
    for n in nodes:
        text = n.text.strip()
        if PULLED_RE.match(text) or text in (PULL_NOTHING, PULL_OFFLINE):
            return text
    return None


# ── On the phone ─────────────────────────────────────────────────────────


def pull_open_note(d: Device, timeout: float = PULL_TIMEOUT) -> str:
    """In the open note: ⋯ › « Ramener depuis Odoo », until the sheet says how it ended; returns that text.

    The pull button is disabled until the sheet has read the note's links,
    so it is waited for enabled. The sheet stays open on its result.
    """
    app.tap_in_view(d, class_name="Button", regex=SYNC_MORE_RE)
    nodes = d.wait_dump(timeout=15, class_name="Button", regex=PULL_RE, enabled=True)
    app.tap_in_view(d, nodes=nodes, class_name="Button", regex=PULL_RE, enabled=True)
    deadline = time.monotonic() + timeout
    while True:
        result = pull_result(d.dump())
        if result is not None:
            return result
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(f"pull sans résultat après {timeout:.0f}s", f"pull without a result after {timeout:.0f}s")
            )
        time.sleep(0.5)


def close_sync_sheet(d: Device) -> None:
    """Closes « Synchro de cette note » by back (its own history entry), until its pull button is gone."""
    d.back()
    d.wait_gone(timeout=10, class_name="Button", regex=PULL_RE)


def wait_banner(d: Device, timeout: float = BANNER_TIMEOUT) -> list[Node]:
    """Reads until the banner shows with « Voir » and « Annuler »; returns that dump.

    UiTimeout after timeout seconds names the banner and the buttons the
    last read showed.
    """
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        text = banner_text(nodes)
        if text is not None and banner_actions(nodes) == (True, True):
            return nodes
        if time.monotonic() >= deadline:
            see, undo = banner_actions(nodes)
            shown = [label for label, on in ((SEE, see), (UNDO, undo)) if on]
            raise UiTimeout(
                tr(
                    f"bandeau du pull incomplet : {text!r}, boutons {shown} au lieu de {[SEE, UNDO]}",
                    f"pull banner incomplete: {text!r}, buttons {shown} instead of {[SEE, UNDO]}",
                )
            )
        time.sleep(0.3)


def require_unbadged(nodes: list[Node], title: str) -> None:
    """UiError unless the list names the note title and does not badge it."""
    if title not in listed_titles(nodes):
        raise UiError(tr(f"note « {title} » absente de la liste", f"note « {title} » missing from the list"))
    if title in badged_titles(nodes):
        raise UiError(
            tr(
                f"la note « {title} », ouverte pendant le pull, porte la pastille « {BADGE} »",
                f"the note « {title} », open during the pull, carries the « {BADGE} » badge",
            )
        )
