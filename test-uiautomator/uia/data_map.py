"""The « Où sont mes données ? » page of ERPLibre Home and a note's inspector, as uiautomator sees them.

Labels are the French texts of ``src/i18n/fr.ts``, key in the comment;
the page is ``src/components/options/sync_data/options_sync_data_component.ts``
and the inspector ``data_where_dialog_component.ts`` in the same folder.
The page shows the guide (each action's title, then its text), then the
state: one group per server, its title the server's host followed by
three rows (« Notes », « Tâches », « Traces GPS »), each row three
counts, then the phone-only group and its two counts. The WebView lists
the page's elements below the screen too, so one dump holds the whole
page and it is read without scrolling. The state is read from the
phone's tables after the page mounts: read_state waits for it.

The pure functions (``missing_actions``, ``page_nodes``, ``counts``, ``state_read``,
``note_title``, ``dialog_nodes``, ``where_lines``, ``where_shown``, ``go_shown``) take a dump or data and
return data; the others drive the phone. Nothing here writes: the page
and the inspector are read-only, and the inspector is closed by « Fermer ».
"""

from __future__ import annotations

import time

from . import app, nfc, options
from .device import Device
from .errors import UiError, UiTimeout
from .lang import tr
from .nodes import Node, find_all

# ── Labels and ids (src/i18n/fr.ts, options_sync_data_component.ts, data_where_dialog_component.ts) ──

PAGE_ID = "options-sync-data-component"  # the page's root
ROW_ID = "sync-data"  # the Options row, registry id
TITLE = "Où sont mes données ?"  # options.sync_data: the row's link content-desc, heading.sync_data
#: data_map.action.<id>.title, in the guide's order (sync, offline, blocked, delete_everywhere,
#: forget, delete_track, upload_off, no_server)
ACTION_TITLES = (
    "Synchroniser",
    "Hors ligne ou serveur injoignable",
    "Opération refusée ou bloquée",
    "Supprimer partout",
    "Oublier sur ce téléphone",
    "Supprimer une trace",
    "Couper l'envoi des traces",
    "Sans serveur",
)
NO_SERVER = "Aucun serveur configuré : toutes vos données sont seulement sur ce téléphone."  # data_map.state.no_server
LOAD_ERROR = "Impossible de lire l'état de vos données sur ce téléphone."  # data_map.state.load_error
LOCAL = "Seulement sur ce téléphone"  # data_map.state.local: the phone-only group's title
# data_map.count.synced, .pending, .error: « … : {count} », in display order
COUNT_PREFIXES = ("Synchronisées : ", "En attente : ", "En erreur ou bloquées : ")
# data_map.state.notes, .tasks, .tracks: a server row's label → its key
ROW_LABELS = {"Notes": "notes", "Tâches": "tasks", "Traces GPS": "tracks"}
# data_map.state.local_notes, .local_tracks: « … : {count} », the phone-only group's counts in order
LOCAL_PREFIXES = ("Notes : ", "Traces GPS : ")
DELETIONS_PREFIX = "Suppressions en attente : "  # data_map.state.deletions, under a server's rows
#: Every count's prefix: a text starting so is a count, never a server's title.
COUNTS = COUNT_PREFIXES + LOCAL_PREFIXES + (DELETIONS_PREFIX,)

#: A note's title is typed with ``input text``: printable ASCII only (textinput.check_typable).
NOTE_TITLE_PREFIX = "UIA donnees "
OPTION_ID = "note__control__option"  # the note's options button, which shows the controls below
WHERE_ID = "note__control__where"  # data_map.where.open: the inspector's control among the note's options
DIALOG_TITLE_ID = "data-where-dialog-title"  # the inspector's heading
DIALOG_TITLE_NOTE = "Où est cette note ?"  # data_map.where.title_note
CLOSE = "Fermer"  # button.close: the inspector's close button
GO_NOTE = "Ouvrir la note"  # data_map.where.go_note
GO_LIST = "Liste des notes"  # data_map.where.go_list
WHERE_LOADING = "Lecture…"  # data_map.where.loading, while the inspector reads the tables
WHERE_PHONE_ONLY = "Seulement sur ce téléphone."  # data_map.where.phone_only
#: data_map.where.state.synced, .pending, .error: the state line under each server of the inspector
WHERE_STATES = ("Synchronisée", "En attente", "En erreur ou bloquée")

#: Seconds the page's guide, its state or the inspector is waited for.
SETTLE = 10.0
#: Texts of the dump quoted by an error, at most.
QUOTED = 12


# ── Pure helpers ─────────────────────────────────────────────────────────


def texts(nodes: list[Node]) -> list[str]:
    """The non-empty texts of the dump, stripped, in order; a child repeating its parent's text is read once."""
    out: list[str] = []
    last: Node | None = None
    for n in nodes:
        text = n.text.strip()
        if not text:
            continue
        if last is not None and n.depth > last.depth and text == last.text.strip():
            continue
        out.append(text)
        last = n
    return out


def missing_actions(nodes: list[Node]) -> list[str]:
    """The action titles of the guide that no text of nodes reads, in the guide's order."""
    shown = set(texts(nodes))
    return [title for title in ACTION_TITLES if title not in shown]


def page_nodes(nodes: list[Node]) -> list[Node]:
    """The nodes inside the page's root when the dump holds it, else the whole dump.

    The navigation bar and the title bar lie outside the root: their texts
    never read as a group or a row.
    """
    roots = find_all(nodes, resource_id=PAGE_ID)
    return options.descendants(nodes, roots[0]) if roots else nodes


def _count(text: str, prefix: str) -> int | None:
    """The number after prefix in text, or None when text is not « prefix<number> »."""
    if not text.startswith(prefix):
        return None
    rest = text[len(prefix) :].strip()
    return int(rest) if rest.isdigit() else None


def counts(nodes: list[Node]) -> dict[str, dict[str, list[int]] | list[int]]:
    """The counts the state shows, by group: a server's host → its rows, LOCAL → [notes, tracks].

    Only the page's root is read (page_nodes).
    A server group starts at a text followed by a row label (its title),
    a count's text excluded (the last count of a row precedes the next
    row's label), and each row label is followed by its counts, read by COUNT_PREFIXES
    in order; the phone-only group starts at LOCAL, its counts read by
    LOCAL_PREFIXES in order. Counts seen before any group's title belong
    to no group and are dropped; a row missing counts keeps the ones read,
    so check_state finds it short.
    """
    seq = texts(page_nodes(nodes))
    out: dict[str, dict[str, list[int]] | list[int]] = {}
    group: str | None = None
    row: str | None = None
    for i, text in enumerate(seq):
        following = seq[i + 1] if i + 1 < len(seq) else None
        if text == LOCAL:
            group, row = LOCAL, None
            out[LOCAL] = []
        elif following in ROW_LABELS and text not in ROW_LABELS and not text.startswith(COUNTS):
            group, row = text, None
            out[text] = {}
        elif text in ROW_LABELS and group not in (None, LOCAL):
            row = ROW_LABELS[text]
            out[group][row] = []  # type: ignore[index]
        elif group == LOCAL:
            values = out[LOCAL]
            if len(values) < len(LOCAL_PREFIXES):  # type: ignore[arg-type]
                value = _count(text, LOCAL_PREFIXES[len(values)])  # type: ignore[arg-type]
                if value is not None:
                    values.append(value)  # type: ignore[union-attr]
        elif group is not None and row is not None:
            values = out[group][row]  # type: ignore[index]
            if len(values) < len(COUNT_PREFIXES):
                value = _count(text, COUNT_PREFIXES[len(values)])
                if value is not None:
                    values.append(value)
    return out


def state_read(nodes: list[Node]) -> bool:
    """Whether the page's state has been read: its root holds LOCAL or LOAD_ERROR.

    Until the page has read the phone's tables, nothing shows under the
    state's title. Once read, the phone-only group always shows, with or
    without servers; a read that failed shows LOAD_ERROR instead.
    """
    shown = texts(page_nodes(nodes))
    return LOCAL in shown or LOAD_ERROR in shown


def note_title(stamp: str) -> str:
    """The title of the note a run makes: NOTE_TITLE_PREFIX then stamp."""
    return NOTE_TITLE_PREFIX + stamp


def _ancestors(nodes: list[Node], node: Node) -> list[Node]:
    """The nodes holding node in the dump, nearest first."""
    out = []
    depth = node.depth
    for n in reversed(nodes[: node.index]):
        if n.depth < depth:
            out.append(n)
            depth = n.depth
    return out


def dialog_nodes(nodes: list[Node]) -> list[Node]:
    """The nodes of the inspector dialog in order; [] without it.

    The dialog is the nearest node holding both the inspector's heading
    (its id, or its title text) and a « Fermer » button: the note's screen
    under it is left out.
    """
    heads = find_all(nodes, resource_id=DIALOG_TITLE_ID) or find_all(nodes, text=DIALOG_TITLE_NOTE)
    if not heads:
        return []
    head = heads[0]
    for box in _ancestors(nodes, head):
        inside = options.descendants(nodes, box)
        if any(n.text.strip() == CLOSE for n in inside):
            return inside
    return [head]


def where_lines(nodes: list[Node]) -> list[str]:
    """The texts of the inspector dialog in order, its title first and « Fermer » last; [] without it."""
    return texts(dialog_nodes(nodes))


def where_shown(lines: list[str]) -> bool:
    """Whether the inspector's lines say where the note is: phone only, or a server's state."""
    return WHERE_PHONE_ONLY in lines or any(state in lines for state in WHERE_STATES)


def go_shown(lines: list[str], label: str) -> bool:
    """Whether a → button labelled label is among the inspector's lines.

    The button's text is its label then the sign « → »; the WebView may
    read the sign after the label in the same text, so a line equal to
    label or starting with label and a space counts.
    """
    return any(line == label or line.startswith(label + " ") for line in lines)


def quote(nodes: list[Node]) -> str:
    """The first QUOTED texts of a dump, joined for an error message."""
    return " | ".join(texts(nodes)[:QUOTED])


# ── Phone ────────────────────────────────────────────────────────────────


def open_page(d: Device) -> list[Node]:
    """From anywhere: Options › « Où sont mes données ? », until the page's root shows; returns that dump."""
    nfc.open_options(d, app.reset_to_home(d))
    options.open_row(d, TITLE)
    return d.wait_dump(timeout=SETTLE, resource_id=PAGE_ID)


def _wait(d: Device, ready, timeout: float) -> tuple[list[Node], bool]:
    """Dumps until ready(nodes) holds or timeout seconds pass; returns the last dump and whether it was ready."""
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        if ready(nodes):
            return nodes, True
        if time.monotonic() >= deadline:
            return nodes, False
        time.sleep(0.3)


def read_guide(d: Device, timeout: float = SETTLE) -> list[Node]:
    """The dump of the open page once it shows the guide's eight action titles.

    UiError naming the titles still missing after timeout seconds.
    """
    nodes, done = _wait(d, lambda n: not missing_actions(n), timeout)
    if not done:
        missing = missing_actions(nodes)
        raise UiError(tr(f"guide sans {missing}", f"guide without {missing}"))
    return nodes


def read_state(d: Device, timeout: float = SETTLE) -> list[Node]:
    """The dump of the open page once its state has been read (state_read).

    The page reads every note, track, link and queued operation before it
    shows a count, so a dump taken as soon as the page's root shows may
    hold no group yet. UiError quoting the screen when the state does not
    show within timeout seconds.
    """
    nodes, done = _wait(d, state_read, timeout)
    if not done:
        raise UiError(
            tr(
                f"« {LOCAL} » absent après {timeout:.0f}s ; écran : {quote(nodes)}",
                f"« {LOCAL} » missing after {timeout:.0f}s; screen: {quote(nodes)}",
            )
        )
    return nodes


def open_note_inspector(d: Device, title: str, timeout: float = SETTLE) -> list[Node]:
    """From anywhere: the note titled title, its options, then ℹ; returns the dump once the inspector has read.

    The inspector shows « Lecture… » while it reads the tables: the dump
    returned holds DIALOG_TITLE_NOTE and no longer that line. UiError
    quoting the screen when the inspector does not show within timeout
    seconds.
    """
    app.open_notes_list(d, app.reset_to_home(d))
    app.open_note(d, title)
    app.tap_in_view(d, resource_id=OPTION_ID)
    shown = d.wait_dump(timeout=SETTLE, resource_id=WHERE_ID)
    app.tap_in_view(d, nodes=shown, resource_id=WHERE_ID)

    def ready(nodes: list[Node]) -> bool:
        lines = where_lines(nodes)
        return DIALOG_TITLE_NOTE in lines and WHERE_LOADING not in lines

    nodes, done = _wait(d, ready, timeout)
    if not done:
        raise UiError(
            tr(
                f"« {DIALOG_TITLE_NOTE} » absent après {timeout:.0f}s ; écran : {quote(nodes)}",
                f"« {DIALOG_TITLE_NOTE} » missing after {timeout:.0f}s; screen: {quote(nodes)}",
            )
        )
    return nodes


def close_dialog(d: Device) -> list[Node]:
    """Touches the inspector's « Fermer »; returns the dump once the inspector is gone (UiTimeout otherwise)."""
    nodes = d.dump()
    buttons = [n for n in dialog_nodes(nodes) if n.text.strip() == CLOSE and n.visible]
    if not buttons:
        raise UiError(tr(f"inspecteur absent ; écran : {quote(nodes)}", f"inspector missing; screen: {quote(nodes)}"))
    d.tap(buttons[0])
    nodes, done = _wait(d, lambda n: not where_lines(n), SETTLE)
    if not done:
        raise UiTimeout(
            tr(
                f"l'inspecteur reste ouvert après « {CLOSE} »",
                f"the inspector stays open after « {CLOSE} »",
            )
        )
    return nodes
