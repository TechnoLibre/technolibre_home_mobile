"""The NFC tool of ERPLibre Home (Options › Cartes NFC), as uiautomator sees it.

Labels are the French texts of ``src/i18n/fr.ts``, key in the comment;
the components are under ``src/components/options/nfc/``.

The pure functions (``writer_tile``, ``footer``, ``reach_band``,
``text_field``, ``open_app_box``, ``approach_title``, ``approach_overlay``,
``approach_button``, ``approach_outcome``, ``history_entry_buttons``,
``template_delete_button``, ``checked_format``) take a dump and return a
node or data; the others drive the phone.

The write wizard keeps a footer (the summary line and « Continuer », or
« Enregistrer » and « Écrire sur la carte ») at the bottom of the page,
over the content: a tile, a box or a line under it is in the dump but
covered. The helpers that tap or read such a node (``tap_found``,
``scroll_into_view``) swipe the page between the title bar and the
footer until the node's centre lies above the footer.

The approach overlay covers the whole tool screen, footer and bottom
navigation included, and scrolls on its own: while it shows, the same
helpers swipe inside it, from its top to its bottom. Once a write has
ended, its result and buttons may lie below the bottom of the screen; the
WebView then reports a button with empty bounds, so a button is tapped
only once brought into view.

Two deletions live here, and only these two: ``delete_template`` and
``delete_own_note``. Each removes what the calling scenario created under
a unique ``uia``/``UIA`` name, and taps a confirmation only after reading
that it names this very template (the native dialog), or this very note
(the note list's delete dialog, ``confirm_note_delete``).
Nothing here arms an erase or a lock, nor empties the history.
"""

from __future__ import annotations

import re
import time
from typing import Callable

from . import app
from .applications import TOUCH_SENSOR, ask_sensor, biometric_prompt
from .chat import _checkable_owner
from .device import PACKAGE, Device
from .errors import ScenarioSkipped, UiError, UiTimeout
from .lang import tr
from .nodes import Node, find_all

# ── Labels (src/i18n/fr.ts) ──────────────────────────────────────────────

OPTIONS_NFC = "Cartes NFC"  # options.nfc: aria-label of the Options entry, heading.nfc
SETTINGS_LINK = "Réglages NFC"  # nfc.settings_link: aria-label of the ⚙ button; heading.nfc_settings
SETTINGS_HINT = "Une fonction désactivée disparaît de l'outil NFC."  # nfc.settings_hint
SETTING_TOOL = "Outil de cartes NFC"  # nfc.setting.tool
# The tool screen's notes when it cannot read nor write (OptionsNfcComponent)
NOT_READY = (
    "L'outil de cartes NFC n'est disponible que sur Android.",  # nfc.android_only
    "Ce téléphone n'a pas de lecteur NFC.",  # nfc.unsupported
    "Le NFC est désactivé dans les réglages du téléphone.",  # nfc.disabled
    "L'outil NFC est désactivé dans les réglages NFC de l'application.",  # nfc.tool_off
)
PANEL_READ = "Lire"  # nfc.panel.read
PANEL_WRITE = "Écrire"  # nfc.panel.write
PANEL_HISTORY = "Historique"  # nfc.panel.history, shown while the history setting is on

# Write wizard (NfcWriteComponent)
WIZARD_QUESTION = "Que voulez-vous écrire ?"  # nfc.wizard.question, the heading above the step-1 tiles
WRITER_TEXT = "Texte"  # nfc.writer.text.label, a step-1 tile
WRITER_GEO = "Point géographique"  # nfc.writer.geo.label, a step-1 tile
CONTINUE = "Continuer"  # nfc.wizard.continue
SUBMIT = "Écrire sur la carte"  # nfc.write.submit
GAUGE_TITLE = "Place utilisée"  # nfc.gauge.title
GAUGE_SIZE_RE = re.compile(r"\d+( / \d+)? octets")  # nfc.gauge.size_of, nfc.gauge.size
REACH_NFC_APP = "Sur un autre téléphone, il faut une app NFC"  # nfc.write.reach.nfc_app (Texte)
OPEN_APP = "Ouvrir ERPLibre au toucher"  # nfc.write.open_app, the <label> wrapping its box
OPEN_APP_HINT = (  # nfc.write.open_app_hint, shown while the box is ticked
    "Ouvre ERPLibre (outil NFC activé), peu importe le contenu ; sans ERPLibre, aucune app ne s'ouvre."
)
GEO_FORMAT_GROUP = "Comment la carte écrit le point"  # nfc.geo.format_title, the radiogroup's aria-label
# nfc.geo.format.osm, .google, .geo, in display order; the default is the first
GEO_FORMATS = ("Lien OpenStreetMap", "Lien Google Maps", "URI geo:")

# Templates (NfcWriteComponent, step "templates")
TEMPLATE_SAVE = "Enregistrer"  # nfc.template.save
TEMPLATES = "Modèles"  # nfc.template.title, the step-1 link and the prompt's title
TEMPLATE_NAME = "Nom du modèle"  # nfc.template.name, the prompt's message
TEMPLATE_SAVED = "Modèle « {name} » enregistré."  # nfc.template.saved
TEMPLATE_DELETE = "Supprimer"  # nfc.template.delete, a button of each template row
TEMPLATE_DELETE_CONFIRM = "Supprimer le modèle « {name} » ?"  # nfc.template.delete_confirm

# Approach overlay (NfcApproachComponent)
APPROACH_TITLE_ID = "nfc-approach-title"  # the id of the overlay's heading, whatever it reads
APPROACH_TITLE = "Approchez la carte"  # nfc.approach.title, while the run waits or writes
# The heading once the run has ended. An app built before these titles keeps
# APPROACH_TITLE after the outcome; the result line below tells it then.
APPROACH_WRITTEN_TITLE = "Carte écrite et vérifiée"  # nfc.approach.written_title
APPROACH_WRITTEN_HINT = "Vous pouvez retirer la carte."  # nfc.approach.written_hint
APPROACH_UNVERIFIED_TITLE = "Carte écrite, non vérifiée"  # nfc.approach.unverified_title
APPROACH_FAILED_TITLE = "Échec de l'écriture"  # nfc.approach.failed_title
APPROACH_TITLES = (APPROACH_TITLE, APPROACH_WRITTEN_TITLE, APPROACH_UNVERIFIED_TITLE, APPROACH_FAILED_TITLE)
OUTCOME_TITLES = {
    APPROACH_WRITTEN_TITLE: "written",
    APPROACH_UNVERIFIED_TITLE: "unverified",
    APPROACH_FAILED_TITLE: "failed",
}
APPROACH_WAITING = "En attente de la carte"  # nfc.approach.waiting, the first phase
APPROACH_CANCEL = "Annuler"  # nfc.write.cancel, shown until the run ends
APPROACH_DONE = "Terminé"  # nfc.approach.done, after a success
APPROACH_BACK = "Retour"  # nfc.wizard.back, after a failure
APPROACH_RETRY = "Réessayer"  # nfc.approach.retry, after a failure
STILL_OPEN = ("écran d'approche toujours ouvert", "approach screen still open")
TAP_ATTEMPTS = 3  # taps on an overlay button before giving up (press_approach_button)
TAP_SETTLE = 3.0  # seconds of dumps after a tap before it counts as lost
# nfc.result.written: written, read back equal; the tool screen under the overlay shows it too
RESULT_WRITTEN = "Carte écrite et vérifiée."
RESULT_UNVERIFIED = (  # nfc.approach.unverified: a blank card formatted by the write
    "Carte écrite. Une carte neuve formatée à l'écriture ne peut pas être relue : "
    "touchez-la dans l'outil pour la vérifier."
)
RESULT_FAILED = (  # nfc.result.<reason> of a failed write
    "Le contenu ne tient pas sur cette carte.",
    "Cette carte est en lecture seule.",
    "Cette carte ne prend pas en charge NDEF.",
    "La carte n'a pas pu être écrite : réessayez.",
    "La carte s'est éloignée trop tôt : tenez-la immobile et réessayez.",
    "La carte relue diffère de ce qui a été écrit.",
    "Ce n'est pas la dernière carte lue : refusé.",
    "Cette carte ne peut pas être verrouillée.",
)

# History and records (NfcHistoryComponent, NfcRecordsViewComponent)
HISTORY_EMPTY = "Aucune carte lue pour l'instant."  # nfc.history.empty
HISTORY_BACK = "Retour à la liste"  # nfc.history.back
HISTORY_ENTRY_MARK = " · "  # entryTitle "<chip> · <uid>", inside every entry button
RECORD_NEW_NOTE = "Nouvelle note"  # nfc.record.new_note
RECORD_APPEND = "Ajouter à une note"  # nfc.record.append
NOTE_PICK = "Choisir une note"  # nfc.note.pick, the picker's heading
PICKER_CANCEL = "Annuler"  # nfc.write.cancel, the picker's last button
NOTE_IMPORTED = "Note « {title} » ajoutée à vos notes."  # nfc.note.imported

# Card received (NfcReceivedComponent)
RECEIVED_HEADING = "Carte reçue"  # heading.nfc_received

# Notice of a card received while a screen that does not open « Carte reçue »
# shows (NfcReceivedNoticeComponent): the text, then « Ouvrir »
# (nfc.received.notice_open) and a close button (aria.close_notification).
# The app routes to « Carte reçue » by itself only from its home screen,
# the NFC settings and the /nfc/ routes (opensReceivedFrom in
# src/services/nfc/received.ts).
RECEIVED_NOTICE = "Contenu NFC reçu, non vérifié."  # nfc.received.notice
# content-desc of the notice's close button, which drops the records the
# notice offers; the sync banner's close button carries the same label
RECEIVED_NOTICE_CLOSE = "Fermer la notification"  # aria.close_notification

# Note list (NoteListComponent, NoteListItemComponent)
EDIT_MODE = "Mode édition"  # button.edit_mode, aria-label of the toggle
DELETE_NOTE_DESC = "Supprimer : {title}"  # aria.delete_named, the row's delete button
# The note list's delete dialog (NoteDeleteDialogComponent), an HTML
# dialog: its title names the note; « Supprimer partout » and « Oublier
# sur ce téléphone » when Odoo holds something of the note, else
# « Supprimer »; « Annuler » always, alone while it reads what Odoo holds.
DELETE_NOTE_TITLE = "Supprimer « {title} » ?"  # note.delete.title
DELETE_EVERYWHERE = "Supprimer partout"  # note.delete.everywhere
DELETE_PLAIN = "Supprimer"  # button.delete

DIALOG_MESSAGE = "android:id/message"
DIALOG_OK = "android:id/button1"  # the positive button of a native AlertDialog
NO_STATE = ("état non exposé", "state not exposed")


# ── Pure helpers ─────────────────────────────────────────────────────────


def _is(node: Node, short_class: str) -> bool:
    return node.class_name.rsplit(".", 1)[-1] == short_class


def writer_tile(nodes: list[Node], writer: str) -> Node | None:
    """The visible step-1 tile of writer (a WRITER_* label), or None.

    A tile is a button whose text is its label, a space, then its hint
    (« Texte Texte brut ; … »): the button reading writer alone or followed
    by a space is taken. A WebView that exposes the label as a node of its
    own (its text exactly writer) gives that node, inside the tile.
    """
    shown = [n for n in nodes if n.visible and n.package == PACKAGE]
    for n in shown:
        if (n.clickable or _is(n, "Button") or _is(n, "ToggleButton")) and (
            n.label == writer or n.label.startswith(writer + " ")
        ):
            return n
    exact = [n for n in shown if n.text == writer]
    return exact[0] if exact else None


def received_notice_close(nodes: list[Node]) -> Node | None:
    """The close button of the notice RECEIVED_NOTICE, or None when nodes do not show the notice.

    The button is the one labelled RECEIVED_NOTICE_CLOSE whose centre lies
    between the top and the bottom of the notice's text: the sync banner's
    close button, of the same label, stands in a row of its own.
    """
    app_nodes = [n for n in nodes if n.package == PACKAGE]
    texts = [n for n in app_nodes if n.text == RECEIVED_NOTICE]
    if not texts:
        return None
    top, bottom = texts[0].bounds[1], texts[0].bounds[3]
    for n in app_nodes:
        if n.content_desc == RECEIVED_NOTICE_CLOSE and top <= n.center[1] <= bottom:
            return n
    return None


def gauge(nodes: list[Node]) -> Node | None:
    """The gauge « Place utilisée » of step 2, or None; its bounds may lie off the screen.

    A WebView exposes the gauge either as nodes of its own, its title
    reading GAUGE_TITLE exactly (that node is taken), or as one node whose
    text runs title, size and fit together (« Place utilisée20 octetsTient
    sur … »), or whose content-desc is the title.
    """
    app_nodes = [n for n in nodes if n.package == PACKAGE]
    for n in app_nodes:
        if n.text == GAUGE_TITLE or n.content_desc == GAUGE_TITLE:
            return n
    for n in app_nodes:
        if n.text.startswith(GAUGE_TITLE):
            return n
    return None


def gauge_size(nodes: list[Node]) -> str | None:
    """The gauge's size in bytes (« 20 octets », « 20 / 868 octets »), or None.

    Read in the gauge's merged text first, else in the first node of the
    app holding a size on its own.
    """
    node = gauge(nodes)
    found = GAUGE_SIZE_RE.search(node.text) if node is not None else None
    if found is not None:
        return found.group(0)
    for n in nodes:
        if n.package == PACKAGE and GAUGE_SIZE_RE.fullmatch(n.text):
            return n.text
    return None


def _parent(nodes: list[Node], node: Node) -> Node | None:
    """The node's parent: the nearest node before it one level up."""
    for n in reversed(nodes[: node.index]):
        if n.depth < node.depth:
            return n
    return None


def footer(nodes: list[Node]) -> Node | None:
    """The wizard's sticky footer, or None: the parent of « Continuer » (step 1) or « Écrire sur la carte » (step 2).

    The footer stays at the bottom of the page over the content, so a
    node whose centre lies under its top is covered by it.
    """
    for label in (CONTINUE, SUBMIT):
        buttons = [n for n in find_all(nodes, text=label) if n.visible]
        if buttons:
            return _parent(nodes, buttons[0])
    return None


def reach_band(nodes: list[Node], node: Node | None, bottom: int) -> tuple[int, int]:
    """The (top, bottom) screen rows where node can be touched and the content swiped.

    top is app.page_top: the page under the title bar, else 0. bottom is the given bottom (the
    navigation bar's top, app.safe_bottom), raised to the top of the
    wizard's footer unless node lies inside that footer. While the approach
    overlay shows, the band is the overlay itself: it covers the footer and
    the navigation bar.
    """
    overlay = approach_overlay(nodes)
    if overlay is not None and overlay.visible:
        return overlay.bounds[1], overlay.bounds[3]
    top = app.page_top(nodes)
    foot = footer(nodes)
    if foot is not None and foot.visible and not (node is not None and node in _subtree(nodes, foot)):
        bottom = min(bottom, foot.bounds[1])
    return top, max(bottom, top + 1)


def text_field(nodes: list[Node]) -> Node | None:
    """The text area of the Texte editor: the first visible EditText of the app.

    The tool screen holds no other field above it; the language field
    comes after it.
    """
    for n in nodes:
        if _is(n, "EditText") and n.package == PACKAGE and n.visible:
            return n
    return None


def open_app_box(nodes: list[Node]) -> Node | None:
    """The « Ouvrir ERPLibre au toucher » checkbox of step 2, or None.

    Its <label> wraps it, so the box usually has no text: it is then the
    last CheckBox before the « Écrire sur la carte » button (the Texte
    preview has no box of its own). A box that does carry the label is
    taken first.
    """
    named = [n for n in nodes if _is(n, "CheckBox") and n.label == OPEN_APP]
    if named:
        return named[0]
    submit = find_all(nodes, text=SUBMIT)
    if not submit:
        return None
    boxes = [n for n in nodes if n.index < submit[0].index and _is(n, "CheckBox")]
    return boxes[-1] if boxes else None


def approach_title(nodes: list[Node]) -> Node | None:
    """The approach overlay's heading, whatever it reads, or None when the overlay is closed.

    The heading is the node of id APPROACH_TITLE_ID, else (a WebView that
    exposes no id) the first node reading one of APPROACH_TITLES. It may
    have scrolled out of the screen: its bounds are not looked at.
    """
    for n in nodes:
        if n.resource_id.split(":id/", 1)[-1] == APPROACH_TITLE_ID:
            return n
    for n in nodes:
        if n.text in APPROACH_TITLES:
            return n
    return None


def approach_overlay(nodes: list[Node]) -> Node | None:
    """The approach overlay: the nearest ancestor of its heading that is a dialog or scrolls; None when closed.

    The WebView exposes the overlay (role="dialog") as an AlertDialog, the
    node that scrolls its content.
    """
    title = approach_title(nodes)
    n = _parent(nodes, title) if title is not None else None
    while n is not None:
        if _is(n, "AlertDialog") or n.scrollable:
            return n
        n = _parent(nodes, n)
    return None


def _approach_scope(nodes: list[Node]) -> list[Node]:
    """The overlay's subtree when the overlay is found, else the whole dump."""
    overlay = approach_overlay(nodes)
    return _subtree(nodes, overlay) if overlay is not None else nodes


def approach_button(nodes: list[Node], label: str) -> Node | None:
    """The overlay's button reading label (APPROACH_DONE, _BACK, _RETRY, _CANCEL), or None.

    Looked for inside the overlay when it is found: the wizard's own
    « Retour » and the picker's « Annuler » lie outside it. A button below
    the screen is returned with its empty bounds (not visible).
    """
    for n in _approach_scope(nodes):
        if n.text == label and (_is(n, "Button") or n.clickable):
            return n
    return None


def _result_line(nodes: list[Node]) -> tuple[str, str] | None:
    """The outcome a result line among nodes gives, as approach_outcome; None when none shows."""
    for i, n in enumerate(nodes):
        if n.text == RESULT_WRITTEN:
            return "written", n.text
        if n.text == RESULT_UNVERIFIED:
            return "unverified", n.text
        if n.text in RESULT_FAILED:
            following = [m.text for m in nodes[i + 1 : i + 3] if m.text]
            advice = following[0] if following and following[0] not in (APPROACH_BACK, APPROACH_RETRY) else ""
            return "failed", f"{n.text} {advice}".strip()
    return None


def approach_outcome(nodes: list[Node]) -> tuple[str, str] | None:
    """The approach overlay's outcome: ("written" | "unverified" | "failed", text), or None while it runs.

    The heading gives the outcome (OUTCOME_TITLES); a heading that still
    reads APPROACH_TITLE leaves it to the result line, read inside the
    overlay only, since the tool screen under it repeats the last result.
    text is the result line when it shows and agrees, else the heading. A
    failure's line is followed by the next step the overlay advises, when
    one shows right after it.
    """
    title = approach_title(nodes)
    kind = OUTCOME_TITLES.get(title.text) if title is not None else None
    line = _result_line(_approach_scope(nodes))
    if kind is None:
        return line
    if line is not None and line[0] == kind:
        return line
    return kind, title.text


def _subtree(nodes: list[Node], node: Node) -> list[Node]:
    """node and its descendants, in document order."""
    out = [node]
    for n in nodes[node.index + 1 :]:
        if n.depth <= node.depth:
            break
        out.append(n)
    return out


def history_entry_buttons(nodes: list[Node]) -> list[Node]:
    """The entry buttons of the open history list, in order.

    An entry is a Button after the « Historique » tab whose own text or a
    descendant's holds the entry title « <chip> · <uid> »; the action
    buttons under the list carry no such text.
    """
    tab = [n for n in find_all(nodes, text=PANEL_HISTORY) if _is(n, "Button") or n.clickable]
    if not tab:
        return []
    entries = []
    for n in nodes:
        if n.index <= tab[0].index or not _is(n, "Button") or not n.visible:
            continue
        if any(HISTORY_ENTRY_MARK in m.label for m in _subtree(nodes, n)):
            entries.append(n)
    return entries


def template_delete_button(nodes: list[Node], name: str) -> Node | None:
    """The « Supprimer » button of the template row named name, or None.

    The row is the name, then « Charger », « Renommer », « Supprimer »:
    the first such button after the name and before the next template's
    name. Exactly one row must carry the name.
    """
    named = [n for n in nodes if n.text == name and not _is(n, "Button")]
    if len(named) != 1:
        return None
    for n in nodes[named[0].index + 1 :]:
        if _is(n, "Button") and n.text == TEMPLATE_DELETE:
            return n
        if n.text and not _is(n, "Button") and n.depth <= named[0].depth:
            return None
    return None


def checked_format(nodes: list[Node]) -> int | None:
    """The index in GEO_FORMATS of the radio that reads checked; None when none or several do."""
    checked = []
    for k, label in enumerate(GEO_FORMATS):
        for n in nodes:
            owner = _checkable_owner(nodes, n) if n.label.startswith(label) else None
            if owner is not None and owner.checked:
                checked.append(k)
                break
    return checked[0] if len(checked) == 1 else None


# ── Navigation ───────────────────────────────────────────────────────────


def bring_into_view(
    d: Device,
    finder: Callable[[list[Node]], Node | None],
    what: str,
    max_swipes: int = 8,
    nodes: list[Node] | None = None,
    swipe_x: Callable[[list[Node], int], int] | None = None,
) -> Node:
    """The node finder picks in a dump, once its centre lies in the reach band (reach_band); returns it untouched.

    The band is the page between the title bar and the wizard's footer, or
    the navigation bar when no footer shows. A node not found or under the
    band brings the page up by a swipe inside the band, a node above it
    (visible above the band, or listed scrolled away above the viewport,
    app.scrolled_above) down by the reverse swipe; the swipe never starts
    on the footer. A finder that returns a node the dump lists off screen
    gets the far reach of app.Approach, which sets the number and length
    of the swipes; then UiError naming what is raised.

    nodes, when given, is the dump the caller has just read of the same
    screen: the first look uses it instead of reading again. No pause
    follows a swipe: the next read waits for the page to stand still
    (see app.tap_in_view).

    Swipes run down the middle of the screen; swipe_x, when given, picks
    their column from the read dump and the screen width instead, for a
    page whose middle holds a view that takes the swipe for itself (a map
    pans rather than letting the page scroll).
    """
    width, height = d.screen_size()
    approach = app.Approach(max_swipes)
    while True:
        if approach.made or nodes is None:
            nodes = d.dump()
        node = finder(nodes)
        top, bottom = reach_band(nodes, node, app.safe_bottom(d, nodes))
        if node is not None and node.visible and top < node.center[1] < bottom - 10:
            return node
        if not approach.another(nodes, node):
            break
        above = node is not None and (
            (node.visible and node.center[1] <= top) or (not node.visible and app.scrolled_above(node, height))
        )
        low, high = approach.span(top, bottom, node, above)
        x = width // 2 if swipe_x is None else swipe_x(nodes, width)
        d.shell("input", "swipe", str(x), str(low), str(x), str(high), "400")
    raise UiError(tr(f"pas atteignable : {what}", f"not reachable: {what}"))


def tap_found(
    d: Device,
    finder: Callable[[list[Node]], Node | None],
    what: str,
    max_swipes: int = 8,
    nodes: list[Node] | None = None,
    swipe_x: Callable[[list[Node], int], int] | None = None,
) -> Node:
    """Taps the node finder picks once bring_into_view has it clear of the footer and the navigation bar.

    nodes: the dump the caller has just read, if any; swipe_x: the swipes'
    column (both: see bring_into_view).
    """
    node = bring_into_view(d, finder, what, max_swipes, nodes, swipe_x)
    d.tap(node)
    return node


def scroll_into_view(d: Device, what: str, max_swipes: int = 8, **criteria) -> Node:
    """The first visible node meeting the criteria, brought clear of the footer (bring_into_view); nothing tapped.

    While none shows, the first one the dump lists off screen is the one
    scrolled toward.
    """

    def first(nodes: list[Node]) -> Node | None:
        found = find_all(nodes, **criteria)
        shown = [n for n in found if n.visible]
        return (shown or found or [None])[0]

    return bring_into_view(d, first, what, max_swipes)


def options_shown(nodes: list[Node]) -> bool:
    """Whether the dump shows the Options page: its root (app.OPTIONS_ID) or its « Cartes NFC » entry."""
    return bool(find_all(nodes, resource_id=app.OPTIONS_ID) or find_all(nodes, desc=OPTIONS_NFC))


def _tap_options_tab(d: Device, nodes: list[Node] | None) -> None:
    """Taps the visible « Options » tab of nodes; without one there, the tab of a dump that shows it, waited for."""
    tab = [n for n in find_all(nodes or [], text=app.NAV_OPTIONS, class_name="TextView") if n.visible]
    d.tap(tab[0] if tab else d.wait_for(timeout=10, text=app.NAV_OPTIONS, class_name="TextView"))


def open_options(d: Device, home: list[Node] | None = None) -> list[Node]:
    """From anywhere in the app, opens the Options tab (through the home screen); returns the dump showing it.

    home is the dump of the home screen the caller has just read (as
    app.reset_to_home returns it): the app is then not brought home again.
    The visible tab is looked for in the home screen's dump, then waited
    for. The Options page (options_shown) is then waited for TAP_SETTLE
    seconds: an interface just mounted may drop the tap, so the tab is
    tapped once more, then the page waited for 10 seconds (UiTimeout).
    """
    if home is None:
        home = app.reset_to_home(d)
    late = ("page Options absente", "Options page missing")
    _tap_options_tab(d, home)
    try:
        return _wait_until(d, options_shown, TAP_SETTLE, late)
    except UiTimeout:
        pass
    _tap_options_tab(d, None)
    return _wait_until(d, options_shown, 10, late)


def options_labels(d: Device, max_swipes: int = 10) -> list[str]:
    """Every label of the open Options page, scrolled to its end, then back to its top.

    The page is read down until two dumps in a row show the same visible
    labels (its end), then swiped down the same way.
    """
    width, height = d.screen_size()
    seen: list[str] = []
    for down in (True, False):
        previous: list[str] | None = None
        for _ in range(max_swipes + 1):
            nodes = d.dump()
            shown = [n.label for n in nodes if n.label and n.visible]
            seen += [label for label in shown if label not in seen]
            if shown == previous:
                break
            previous = shown
            start, end = (height * 7 // 10, height * 3 // 10) if down else (height * 3 // 10, height * 7 // 10)
            d.shell("input", "swipe", str(width // 2), str(start), str(width // 2), str(end), "300")
            time.sleep(0.5)
    return seen


def open_tool(d: Device, ready: bool = True, timeout: float = 10, home: list[Node] | None = None) -> None:
    """Options › Cartes NFC, up to its ⚙ button; with ready, until the Lire / Écrire tabs show.

    A tool that cannot read nor write (not Android, no NFC reader, NFC
    off in the phone, tool off in Réglages NFC) shows a note instead of
    the tabs: with ready, that note raises ScenarioSkipped. Nothing is
    switched on by the test. home: see open_options. The tabs are looked
    for first in the dump that showed the ⚙ button.
    """
    app.tap_in_view(d, nodes=open_options(d, home), desc=OPTIONS_NFC)
    nodes = d.wait_dump(timeout=10, desc=SETTINGS_LINK)
    if not ready:
        return
    deadline = time.monotonic() + timeout
    while True:
        if find_all(nodes, text=PANEL_READ) and find_all(nodes, text=PANEL_WRITE):
            return
        notes = [n.text for n in nodes if n.text in NOT_READY]
        if notes:
            raise ScenarioSkipped(
                tr(f"outil NFC indisponible : « {notes[0]} »", f"NFC tool unavailable: « {notes[0]} »")
            )
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(
                    f"onglets « {PANEL_READ} » et « {PANEL_WRITE} » absents après {timeout:.0f}s",
                    f"tabs « {PANEL_READ} » and « {PANEL_WRITE} » missing after {timeout:.0f}s",
                )
            )
        time.sleep(0.3)
        nodes = d.dump()


def open_writer(d: Device, writer: str) -> list[Node]:
    """In the open tool: Écrire, the writer's tile (writer_tile, above the footer), Continuer; returns step 2's dump.

    The tile is looked for first in the dump that showed the wizard's
    question.
    """
    d.tap(d.wait_for(timeout=10, text=PANEL_WRITE))
    question = d.wait_dump(timeout=10, text=WIZARD_QUESTION)
    tap_found(d, lambda nodes: writer_tile(nodes, writer), writer, nodes=question)
    d.tap(d.wait_for(timeout=10, text=CONTINUE, enabled=True))
    return d.wait_dump(timeout=10, text=SUBMIT)


def type_card_text(d: Device, text: str, nodes: list[Node] | None = None) -> None:
    """Types text (ASCII) into the Texte editor of step 2, read back, keyboard closed.

    nodes is step 2's dump just read (open_writer returns it): its field
    is touched without reading the screen again; without nodes, or when
    they hold no field, a dump holding one is waited for. The field
    touched is text_field, else the first EditText.
    """
    if nodes is None or not find_all(nodes, class_name="EditText"):
        nodes = d.wait_dump(timeout=10, class_name="EditText")
    d.tap(text_field(nodes) or find_all(nodes, class_name="EditText")[0])
    d.type_checked(text, text_field)
    d.hide_keyboard()


def open_text_editor(d: Device, text: str, home: list[Node] | None = None) -> None:
    """From anywhere: the tool, Écrire › Texte, text typed; step 2 is shown.

    home: the home screen's dump just read, if any (see open_options).
    """
    open_tool(d, home=home)
    type_card_text(d, text, open_writer(d, WRITER_TEXT))


def tick_open_app(d: Device) -> None:
    """Ticks « Ouvrir ERPLibre au toucher » unless its hint already shows; UiError when the hint does not follow.

    The box is looked for first in the dump that read the hint absent.
    The page may still move under the closing keyboard, so a tap the hint
    does not follow within TAP_SETTLE seconds is lost: the box is found
    again in a fresh dump and tapped once more, unless that dump shows the
    hint; then the hint is waited for 5 seconds.
    """
    late = (f"« {OPEN_APP} » ne se coche pas (aide absente)", f"« {OPEN_APP} » does not tick (hint missing)")
    nodes = d.dump()
    if find_all(nodes, text=OPEN_APP_HINT):
        return
    tap_found(d, open_app_box, OPEN_APP, nodes=nodes)
    try:
        _wait_until(d, lambda nodes: bool(find_all(nodes, text=OPEN_APP_HINT)), TAP_SETTLE, late)
        return
    except UiTimeout:
        pass
    nodes = d.dump()
    if not find_all(nodes, text=OPEN_APP_HINT):
        tap_found(d, open_app_box, OPEN_APP, nodes=nodes)
    try:
        _wait_until(d, lambda nodes: bool(find_all(nodes, text=OPEN_APP_HINT)), 5, late)
    except UiTimeout as exc:
        raise UiError(tr(*late)) from exc


def _wait_until(d: Device, ready: Callable[[list[Node]], bool], timeout: float, late: tuple[str, str]) -> list[Node]:
    """Dumps until ready holds for a dump, and returns it.

    UiTimeout with late, a (French, English) pair, after timeout seconds.
    """
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        if ready(nodes):
            return nodes
        if time.monotonic() >= deadline:
            raise UiTimeout(tr(f"{late[0]} après {timeout:.0f}s", f"{late[1]} after {timeout:.0f}s"))
        time.sleep(0.3)


def arm(d: Device) -> None:
    """Taps « Écrire sur la carte » and waits for the approach overlay, its heading reading anything."""
    app.tap_in_view(d, text=SUBMIT)
    wait_approach(d)


def wait_approach(d: Device) -> None:
    """Waits 10 seconds at most for the approach overlay, its heading reading anything (UiTimeout)."""
    _wait_until(
        d,
        lambda nodes: approach_title(nodes) is not None,
        10,
        (f"écran d'approche « {APPROACH_TITLE} » absent", f"approach screen « {APPROACH_TITLE} » missing"),
    )


def approach_gone(nodes: list[Node]) -> bool:
    """Whether the approach overlay's heading (approach_title, any version) has left the dump."""
    return approach_title(nodes) is None


def wait_approach_gone(d: Device, timeout: float = 10) -> None:
    """Waits until the approach overlay has left the dump (approach_gone)."""
    _wait_until(d, approach_gone, timeout, STILL_OPEN)


def press_approach_button(
    d: Device,
    label: str,
    done: Callable[[list[Node]], bool],
    late: tuple[str, str],
    timeout: float = 10,
) -> None:
    """Taps the overlay's button reading label until done holds for a dump; at most TAP_ATTEMPTS taps.

    The WebView does not turn every tap that `input tap` injects into a
    click: the button stays and nothing changes, while the same tap sent
    again is clicked. So each tap (tap_found, the button brought into view
    anew) is followed by TAP_SETTLE seconds of dumps; while done does not
    hold and the button still shows, it is tapped again. A button gone
    without done holding is waited on for timeout seconds; the last tap
    too. UiTimeout with late, a (French, English) pair, naming the taps.
    """
    for attempt in range(1, TAP_ATTEMPTS + 1):
        tap_found(d, lambda nodes: approach_button(nodes, label), label)
        deadline = time.monotonic() + (timeout if attempt == TAP_ATTEMPTS else TAP_SETTLE)
        while True:
            nodes = d.dump()
            if done(nodes):
                return
            if time.monotonic() >= deadline:
                break
            time.sleep(0.3)
        if attempt < TAP_ATTEMPTS and approach_button(nodes, label) is None:
            _wait_until(d, done, timeout, late)
            return
    raise UiTimeout(
        tr(
            f"{late[0]} après {TAP_ATTEMPTS} appuis sur « {label} »",
            f"{late[1]} after {TAP_ATTEMPTS} taps on « {label} »",
        )
    )


def cancel_approach(d: Device) -> None:
    """Taps the overlay's « Annuler » and waits until the overlay is gone and « Écrire sur la carte » is enabled again.

    The write button stays disabled while anything is armed, so its being
    enabled is the proof that the plugin was disarmed.
    """
    press_approach_button(d, APPROACH_CANCEL, approach_gone, STILL_OPEN)
    d.wait_for(timeout=10, text=SUBMIT, enabled=True)


def close_approach(d: Device) -> None:
    """Taps « Terminé », shown once a write has succeeded, until the overlay is gone (press_approach_button)."""
    press_approach_button(d, APPROACH_DONE, approach_gone, STILL_OPEN)


def close_received_notice(d: Device, nodes: list[Node]) -> bool:
    """Taps the close button of the notice RECEIVED_NOTICE when nodes show it; returns whether it tapped.

    Reads nothing: nodes is a dump the caller already holds. Closing drops
    the records the notice offers, as the person's tap on the cross does.
    """
    close = received_notice_close(nodes)
    if close is None:
        return False
    d.tap(close)
    return True


def back_from_approach(d: Device) -> None:
    """Taps « Retour », shown once a write has failed, until the overlay is gone (press_approach_button)."""
    press_approach_button(d, APPROACH_BACK, approach_gone, STILL_OPEN)


def retry_approach(d: Device) -> None:
    """Taps « Réessayer », shown once a write has failed, until the run waits again (press_approach_button).

    The overlay stays open: its heading reads APPROACH_TITLE again and the
    outcome is gone (approach_outcome None).
    """
    press_approach_button(
        d,
        APPROACH_RETRY,
        lambda nodes: (
            (title := approach_title(nodes)) is not None
            and title.text == APPROACH_TITLE
            and approach_outcome(nodes) is None
        ),
        (f"« {APPROACH_RETRY} » ne relance pas l'écriture", f"« {APPROACH_RETRY} » does not start the write again"),
    )


def _dialog_message(d: Device, timeout: float = 10) -> str:
    return d.wait_for(timeout=timeout, resource_id=DIALOG_MESSAGE).text


def confirm_dialog(d: Device, expected: str, timeout: float = 10) -> None:
    """Taps the positive button of the native dialog only when its message is expected.

    Any other message is cancelled with back and raises UiError quoting it.
    """
    message = _dialog_message(d, timeout)
    if message != expected:
        d.back()
        raise UiError(
            tr(
                f"dialogue inattendu : « {message} » (attendu « {expected} »)",
                f"unexpected dialog: « {message} » (expected « {expected} »)",
            )
        )
    d.tap(d.wait_for(timeout=5, resource_id=DIALOG_OK))


# ── Templates ────────────────────────────────────────────────────────────


def _prompt_field(nodes: list[Node]) -> Node | None:
    """The EditText of the native prompt: the first one after its message."""
    message = find_all(nodes, resource_id=DIALOG_MESSAGE)
    if not message:
        return None
    for n in nodes[message[0].index + 1 :]:
        if _is(n, "EditText"):
            return n
    return None


def save_template(d: Device, name: str) -> None:
    """On step 2: « Enregistrer », name (ASCII) typed into the prompt, then OK.

    Returns once OK is tapped: from then on the template may be stored, so
    a caller that deletes it opens its cleanup before template_saved.
    Raises ScenarioSkipped when the button is absent (Modèles off in
    Réglages NFC), UiError when the prompt is not the template's.
    """
    if d.find(text=TEMPLATE_SAVE, class_name="Button") is None:
        raise ScenarioSkipped(
            tr("« Modèles » désactivé dans Réglages NFC", "« Modèles » turned off in the NFC settings")
        )
    app.tap_in_view(d, text=TEMPLATE_SAVE, class_name="Button")
    message = _dialog_message(d)
    if message != TEMPLATE_NAME:
        d.back()
        raise UiError(tr(f"invite inattendue : « {message} »", f"unexpected prompt: « {message} »"))
    field = d.wait_for(timeout=5, class_name="EditText")
    d.tap(_prompt_field(d.dump()) or field)
    d.type_checked(name, _prompt_field)
    d.hide_keyboard()
    d.tap(d.wait_for(timeout=5, resource_id=DIALOG_OK))


def template_saved(d: Device, name: str) -> None:
    """Waits for « Modèle « name » enregistré. », scrolling down to it when it stays unseen.

    The line sits just above the sticky footer: on a page taller than the
    screen it is out of view, and the dump leaves out a WebView node off
    the screen. Raises UiError when it is not found.
    """
    line = TEMPLATE_SAVED.format(name=name)
    try:
        d.wait_for(timeout=5, text=line)
    except UiTimeout:
        scroll_into_view(d, line, text=line)


def open_templates(d: Device) -> None:
    """From anywhere: the tool, Écrire, then the step-1 « Modèles » link."""
    open_tool(d)
    d.tap(d.wait_for(timeout=10, text=PANEL_WRITE))
    d.tap(d.wait_for(timeout=10, text=TEMPLATES, class_name="Button"))
    d.wait_for(timeout=10, regex=r"^(Aucun modèle pour l'instant\.|Charger)$")


def delete_template(d: Device, name: str) -> None:
    """Deletes the one template named name: its row's « Supprimer », then OK on the confirmation naming it.

    Raises UiError when no single row carries the name or the dialog names
    another template; UiTimeout when the row is still listed after.
    """
    open_templates(d)
    tap_found(d, lambda nodes: template_delete_button(nodes, name), f"{TEMPLATE_DELETE} « {name} »")
    confirm_dialog(d, TEMPLATE_DELETE_CONFIRM.format(name=name))
    d.wait_gone(timeout=10, text=name)


# ── Notes ────────────────────────────────────────────────────────────────

# The title of a note delete dialog, whichever note it names
_ANY_DELETE_TITLE = re.compile("^" + re.escape(DELETE_NOTE_TITLE).replace(re.escape("{title}"), ".+") + "$")


def confirm_note_delete(d: Device, title: str, timeout: float = 10) -> str:
    """Taps the deletion of the note list's delete dialog once it names the note titled title.

    Waits for the dialog's title DELETE_NOTE_TITLE of that note and for
    its choices: taps « Supprimer partout » when offered, else
    « Supprimer », and returns the label tapped. A native dialog, or a
    delete dialog titled for another note, is closed with back and raises
    UiError quoting it, nothing tapped; UiTimeout once timeout seconds
    pass without the choices.
    """
    expected = DELETE_NOTE_TITLE.format(title=title)
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        message = find_all(nodes, resource_id=DIALOG_MESSAGE)
        if message:
            text = message[0].text
            d.back()
            raise UiError(tr(f"dialogue inattendu : « {text} »", f"unexpected dialog: « {text} »"))
        if find_all(nodes, text=expected):
            for label in (DELETE_EVERYWHERE, DELETE_PLAIN):
                button = find_all(nodes, text=label, class_name="Button")
                if button:
                    d.tap(button[0])
                    return label
        else:
            other = find_all(nodes, regex=_ANY_DELETE_TITLE)
            if other:
                text = other[0].text or other[0].content_desc
                d.back()
                raise UiError(
                    tr(
                        f"dialogue d'une autre note : « {text} » (attendu « {expected} »)",
                        f"dialog of another note: « {text} » (expected « {expected} »)",
                    )
                )
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(
                    f"pas de choix de suppression après {timeout:.0f}s : « {expected} »",
                    f"no delete choice after {timeout:.0f}s: « {expected} »",
                )
            )
        time.sleep(0.3)


def delete_own_note(ctx, title: str, timeout: float = 60.0) -> None:
    """Deletes the note titled title through the note list's edit mode, then leaves edit mode.

    « Mode édition », the row's « Supprimer : <title> », then the delete
    dialog's « Supprimer partout », or « Supprimer » for a note Odoo never
    saw (confirm_note_delete): « Supprimer partout » also deletes in Odoo
    what the run's own tracks sent there, the note being the run's own by
    its unique title. The app may then ask for the biometric sensor,
    asked once in a box (applications.ask_sensor). Returns once the row is gone; any other
    native dialog fails with its message, after timeout seconds UiTimeout.
    """
    d = ctx.device
    listing = app.open_notes_list(d, app.reset_to_home(d))
    toggle = find_all(listing, desc=EDIT_MODE)
    d.tap(toggle[0] if toggle else d.wait_for(timeout=10, desc=EDIT_MODE))
    try:
        app.tap_in_view(d, desc=DELETE_NOTE_DESC.format(title=title))
        label = confirm_note_delete(d, title)
        ctx.log(tr(f"suppression : « {label} »", f"deletion: « {label} »"))
        deadline = time.monotonic() + timeout
        told = False
        row = app.OPEN_NOTE_DESC.format(title=title)
        while True:
            nodes = d.dump()
            message = find_all(nodes, resource_id=DIALOG_MESSAGE)
            if message:
                text = message[0].text
                d.back()
                raise UiError(tr(f"suppression refusée : « {text} »", f"delete refused: « {text} »"))
            if not find_all(nodes, desc=row) and find_all(nodes, resource_id=app.NOTES_ADD_ID):
                return
            if not told and biometric_prompt(nodes):
                ask_sensor(ctx, timeout)
                told = True
            if time.monotonic() > deadline:
                sensor = tr(*TOUCH_SENSOR)
                raise UiTimeout(
                    tr(
                        f"note « {title} » toujours listée après {timeout:.0f}s : {sensor}",
                        f"note « {title} » still listed after {timeout:.0f}s: {sensor}",
                    )
                )
            time.sleep(0.3)
    finally:
        try:
            toggle = d.find(desc=EDIT_MODE)
            if toggle is not None:
                d.tap(toggle)
        except Exception:  # noqa: BLE001 — leaving edit mode is tidying, the outcome stays the delete's
            pass
