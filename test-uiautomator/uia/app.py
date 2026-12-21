"""The ERPLibre Home screens, as uiautomator sees them, and the steps across them.

Every label below is the French text of the app (the phone is in French),
with the source that renders it. What the WebView exposes was read on a
device dump, and differs from the HTML in three ways the helpers rely on:

- a ``<button>`` or ``role="button"`` keeps its ``aria-label`` as
  content-desc, but an element with ``role="listitem"`` loses it. The home
  cards are buttons inside list items: each exposes its aria-label
  (« 4 notes — ouvrir la liste », « Cartes »), not its visible text;
- a ``<label>`` that WRAPS a checkbox exposes neither its text nor the
  checkbox's state: the CheckBox node has no text, ``checkable="false"`` and
  ``checked="false"`` even when ticked. A ``<label for=…>`` keeps its text;
- an HTML ``id`` becomes the node's resource-id (``note__title``,
  ``config-picker-title``, ``sync-project-0``).

So the sync panel is read by position and by what a ticked box makes the
app render: a server is selected when its kind boxes follow it, the Task
kind is ticked when "Projet de la nouvelle tâche" shows under it.

Nothing here taps a destructive control: no delete, archive, uninstall,
"Réinitialiser navigateur", nor the positive button of an unknown dialog.
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass, field

from . import android
from .device import PACKAGE, Device
from .errors import UiError, UiTimeout
from .lang import tr
from .nodes import Node, find_all

# ── Labels (src/i18n/fr.ts unless stated) ────────────────────────────────

NAV_HOME = "Accueil"  # nav.home, NavbarComponent
NAV_OPTIONS = "Options"  # nav.options
# The home card of the notes: its aria-label (aria.open_note_list_one/_many),
# or its text on a build whose cards were list items, upper-cased by the CSS.
HOME_NOTES_CARD = re.compile(r"(?i)^(notes|\d+ notes? — ouvrir la liste)$")
HOME_ID = "home-component"  # HomeComponent root <div id="home-component">
CONTENT_ID = "content-component"  # ContentComponent, the routed page of the mounted app
BOOT_SCREEN_ID = "boot-screen"  # src/index.html, shown until the interface mounts
NOTES_ADD_ID = "notes-add"  # NoteListComponent, aria-label button.new_note
NOTES_ADD_DESC = "Nouvelle note"  # button.new_note
OPEN_NOTE_DESC = "Ouvrir la note : {title}"  # aria.open_note_named
NOTE_TITLE_ID = "note__title"  # NoteContentComponent textarea
NOTE_BACK_DESC = "Retour à la liste des notes"  # aria.back_to_notes
NOTE_MENU_TEXT = "⋮"  # NoteComponent breadcrumb__options-btn
NOTE_MENU_SYNC_TARGETS = "☁ Cibles et activités…"  # "☁ " + button.sync_targets
NAV_ID = "nav"  # NavbarComponent <nav id="nav">: taps above its top only

# NoteComponent.syncTitle: the breadcrumb sync button's aria-label per status
SYNC_TITLE_RE = re.compile(
    r"^(Pousser vers Odoo|Synchronisé|Erreur de sync|Modifications en attente|Conflit|Sync en cours)"
)
SYNC_STATUS_BY_PREFIX = {
    "Pousser vers Odoo": "none",
    "Synchronisé": "synced",
    "Erreur de sync": "error",
    "Modifications en attente": "pending",
    "Conflit": "conflict",
    "Sync en cours": "syncing",
}

# Sync panel (NoteComponent template, breadcrumb__config-picker)
PANEL_TITLE_ID = "config-picker-title"  # label.sync_with "Synchroniser avec :"
PANEL_LOADING = "Vérification du serveur…"  # label.sync_target_loading
PANEL_CONFIRM = "Synchroniser"  # button.synchronise
PANEL_CANCEL = "Annuler"  # button.cancel
PANEL_ACTIVITIES = "Activités et messages"  # label.sync_kind_attached
PANEL_COMPANY = "Société des nouveaux enregistrements"  # label.sync_company
PANEL_TASK_PROJECT = "Projet de la nouvelle tâche"  # label.sync_target_project
PANEL_LEAD_PARTNER = "Client de l'opportunité"  # label.sync_target_partner
PANEL_INVOICE_PARTNER = "Client ou fournisseur"  # label.sync_invoice_partner
PANEL_QUEUED = "En attente d'envoi."  # label.sync_target_queued
PANEL_LATER = "Choisir plus tard (en ligne)"  # label.sync_target_later
PANEL_NO_PROJECT = "Sans projet (tâche personnelle)"  # label.sync_target_no_project
PANEL_LINKED_RE = re.compile(r"^Lié à #(\d+)$")  # label.sync_target_linked
PANEL_UNUSABLE = (
    "Ce module n'est pas installé sur ce serveur.",  # label.sync_target_unusable_missing_model
    "Vous ne pouvez pas créer ces enregistrements sur ce serveur.",  # …_no_access
)
# PICKER_KINDS in src/services/targetPicker.ts: the order of the kind boxes
KINDS = ("task", "lead", "invoice")
KIND_SHOWN_WHEN_TICKED = {
    "task": PANEL_TASK_PROJECT,
    "lead": PANEL_LEAD_PARTNER,
    "invoice": PANEL_INVOICE_PARTNER,
}

# Options page (OptionsComponent and its children)
OPTIONS_ID = "options-component"  # OptionsComponent root <div id="options-component">
OPTIONS_MIGRATION_HISTORY = "Historique des migrations"  # options.migration_history: the row link's name
MIGRATION_DIALOG_TITLE = "Historique migrations"  # its Dialog.alert title
BOOT_ERROR_RE = re.compile(r"^Erreur : ")  # boot.error

# reset_to_home: seconds after a round that acted on the screen (back, a
# tap, a launch), for it to answer; after a round that only waited (the
# boot screen), seconds before the next read, which itself waits for an
# idle screen.
RESET_ACTED_PAUSE = 1.0
RESET_IDLE_PAUSE = 0.3


# ── Navigation ────────────────────────────────────────────────────────────


def safe_bottom(d: Device, nodes: list[Node]) -> int:
    """The lowest y a tap may reach: the top of the bottom navigation, else the screen."""
    nav = find_all(nodes, resource_id=NAV_ID)
    if nav and nav[0].visible:
        return nav[0].bounds[1]
    return d.screen_size()[1]


def page_top(nodes: list[Node]) -> int:
    """The top of the app's first visible scrollable node (the page under the title bar), else 0."""
    scrollers = [n for n in nodes if n.scrollable and n.visible and n.package == PACKAGE]
    return scrollers[0].bounds[1] if scrollers else 0


def clear_of_top(node: Node, top: int) -> bool:
    """Whether a tap on node's centre clears the page's top edge top: node lies above the page, or 10 px below.

    A row brought down from above shows first as a sliver under the edge,
    a pixel or two high: a tap there would touch the edge itself, or
    whatever is fixed over the page's top. A node wholly above the page
    (the title bar) is not part of it and is tapped as it is.
    """
    return node.bounds[3] <= top or node.center[1] > top + 10


# Scrolling toward a node: how many swipes a search makes (Approach)
FAR_SWIPES = 40  # toward a node the dump lists: some forty screens of a long list
STILL_SWIPES = 2  # swipes in a row that leave the screen unchanged: the end of the scroll


def scrolled_above(node: Node, height: int) -> bool:
    """Whether node lies wholly above the viewport: collapsed onto its top edge, in the upper half of the screen.

    A WebView lists every element of its page, the ones scrolled out of
    sight included: one wholly above the viewport reads ``[x1,top][x2,top]``
    (zero height, on the page's top edge), one wholly below it
    ``[0,0][0,0]`` (see domdump).
    """
    _, y1, _, y2 = node.bounds
    return y1 == y2 and 0 < y1 < height // 2


def screen_signature(nodes: list[Node]) -> tuple:
    """What a swipe changes on screen: the bounds and labels of the visible nodes."""
    return tuple((n.bounds, n.text, n.content_desc) for n in nodes if n.visible)


class Approach:
    """The swipes of a search that brings one node within reach: how many, how long, when they stop.

    A target absent from the dump gets max_swipes, the page may still be
    loading it. A target the dump lists, off screen or not yet clear of
    the bottom bars, gets up to FAR_SWIPES (or max_swipes when larger) as
    long as the swipes move the screen: STILL_SWIPES in a row that leave
    screen_signature unchanged mean the scroll has reached its end. Only
    reads that list the target count toward STILL_SWIPES: a page that
    stood still while loading may scroll once the target is rendered.

    A target the dump lists off screen, never yet seen on it, gets long
    swipes (75 % to 25 % of the band): half a band per swipe, so a row
    just past the band's edge lands inside it rather than beyond the other
    edge. Once the target has shown, or the swipes have changed direction
    (a fling carried it past the band), swipes are short (60 % to 40 %),
    so the row stops in the band instead of running on under the
    navigation or the title bar.
    """

    def __init__(self, max_swipes: int):
        self.max_swipes = max_swipes
        self.made = 0
        self.still = 0
        self.last: tuple | None = None
        self.near = False
        self.upward: bool | None = None

    def another(self, nodes: list[Node], target: Node | None) -> bool:
        """Whether one more swipe is allowed after the read nodes, in which target was found (None: absent)."""
        signature = screen_signature(nodes)
        self.still = self.still + 1 if target is not None and signature == self.last else 0
        self.last = signature
        if target is None:
            allowed = self.made < self.max_swipes
        else:
            allowed = self.made < max(FAR_SWIPES, self.max_swipes) and self.still < STILL_SWIPES
        if allowed:
            self.made += 1
        return allowed

    def span(self, top: int, bottom: int, target: Node | None, above: bool) -> tuple[int, int]:
        """The rows (from, to) of the next swipe in the band top..bottom: toward the top, or the bottom when above."""
        if target is not None:
            upward = not above
            if target.visible or (self.upward is not None and self.upward != upward):
                self.near = True
            self.upward = upward
        far = target is not None and not self.near
        start, end = (75, 25) if far else (60, 40)
        low, high = top + (bottom - top) * start // 100, top + (bottom - top) * end // 100
        return (high, low) if above else (low, high)


def tap_in_view(
    d: Device, max_swipes: int = 8, nodes: list[Node] | None = None, hold_ms: int | None = None, **criteria
) -> Node:
    """Taps the first node meeting the criteria once its centre is clear of the page's edges.

    A node hidden under the bottom navigation, below the screen, above it
    or showing only as a sliver under the page's top edge (clear_of_top)
    is brought into view by swipes first: tapping its centre as reported
    would touch the navigation or the edge instead. The swipes run in the
    page, from its top (page_top) to the navigation's (safe_bottom): one
    that started on a bottom bar would move nothing. The target is the
    first visible match, else the first match the dump lists off screen;
    the number and length of the swipes follow Approach, after which
    UiError is raised. No pause follows a swipe: the next read waits for
    the page to stand still (a uiautomator dump waits for an idle screen,
    a DOM read for INPUT_SETTLE and a page that no longer scrolls). nodes,
    when given, is the dump the caller has just read of the same screen:
    the first look uses it instead of reading again. hold_ms, when given,
    turns the tap into a touch held that many milliseconds on the same
    point (Device.long_press).
    """
    width, height = d.screen_size()
    approach = Approach(max_swipes)
    while True:
        if approach.made or nodes is None:
            nodes = d.dump()
        found = find_all(nodes, **criteria)
        shown = [n for n in found if n.visible]
        top, bottom = page_top(nodes), safe_bottom(d, nodes)
        if shown and 0 < shown[0].center[1] < bottom - 10 and clear_of_top(shown[0], top):
            if hold_ms is None:
                d.tap(shown[0])
            else:
                d.long_press(shown[0], hold_ms)
            return shown[0]
        target = (shown or found or [None])[0]
        if not approach.another(nodes, target):
            break
        above = target is not None and (
            scrolled_above(target, height) or (target.visible and not clear_of_top(target, top))
        )
        low, high = approach.span(top, max(bottom, top + 1), target, above)
        d.shell("input", "swipe", str(width // 2), str(low), str(width // 2), str(high), "400")
    raise UiError(
        tr(
            f"pas atteignable sans défiler davantage : {criteria}",
            f"not reachable without scrolling further: {criteria}",
        )
    )


def at_home(nodes: list[Node]) -> bool:
    """Whether the dump is the home screen: its component, or its Notes card without the note list or editor.

    The note list's heading also reads "Notes": its add button and the
    editor's title field tell it apart.
    """
    if find_all(nodes, resource_id=HOME_ID):
        return True
    return bool(
        [n for n in find_all(nodes, regex=HOME_NOTES_CARD) if n.visible]
        and not find_all(nodes, resource_id=NOTES_ADD_ID)
        and not find_all(nodes, resource_id=NOTE_TITLE_ID)
    )


def mounted(nodes: list[Node]) -> bool:
    """Whether the app's interface is mounted: its content root shows and the boot screen does not."""
    booting = [n for n in find_all(nodes, resource_id=BOOT_SCREEN_ID) if n.visible]
    return bool(find_all(nodes, resource_id=CONTENT_ID)) and not booting


def reset_to_home(d: Device, timeout: float = 30, max_backs: int = 4) -> list[Node]:
    """Brings the app to the front and on its home screen; returns the dump showing it. Every scenario starts here.

    Each round first hides the soft keyboard: it covers the bottom
    navigation, and a tap meant for "Accueil" would type into the focused
    field instead. Then, from a fresh dump: Android's app chooser, which
    a card near the phone brings up, by back (android.dismiss_app_chooser,
    MAX_DISMISSALS times at most, then UiError); a runtime permission
    request (android.is_permission_request) by back, which dismisses it
    without refusing, where launch would bring it back as it was; another
    app in front is answered by launch; a native dialog by back, which
    cancels it; the sync panel by its "Annuler", which records nothing;
    the in-app web view by its native close button; any other screen by a
    tap on "Accueil". A mounted screen (see mounted) without the navigation, or
    still there after two taps on "Accueil" (an editor, a modal), gets
    back, at most max_backs times in all; a back that leaves the app is
    answered by launch. The boot screen is waited for, never backed out
    of. Nothing closes the app or clears its data. Raises UiError on a
    boot error, UiTimeout after timeout seconds.

    A round that acted is followed by RESET_ACTED_PAUSE seconds, one that
    only waited (the boot screen) by RESET_IDLE_PAUSE. The dump returned
    lets the caller find the home screen's controls without reading it
    again.
    """
    with android.dismissals(d, android.MAX_DISMISSALS):
        return _reset_to_home(d, timeout, max_backs)


def _reset_to_home(d: Device, timeout: float, max_backs: int) -> list[Node]:
    """The rounds of reset_to_home, its chooser dismissals bounded; returns the home screen's dump."""
    d.launch()
    backs = taps = 0
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        d.hide_keyboard()
        nodes = d.dump()
        boot_error = find_all(nodes, regex=BOOT_ERROR_RE)
        if boot_error:
            raise UiError(tr(f"erreur au démarrage : {boot_error[0].label}", f"boot error: {boot_error[0].label}"))
        home = [n for n in find_all(nodes, text=NAV_HOME, class_name="TextView") if n.visible]
        acted = True
        if android.dismiss_app_chooser(d, nodes):
            pass
        elif android.is_permission_request(nodes):
            d.back()
        elif nodes and not any(n.package == PACKAGE for n in nodes):
            d.launch()
        elif find_all(nodes, resource_id="android:id/alertTitle") or find_all(nodes, resource_id="android:id/message"):
            d.back()
        elif find_all(nodes, resource_id=PANEL_TITLE_ID):
            # The sync panel is aria-modal: the navigation is hidden behind it
            cancel_panel(d)
        elif find_all(nodes, resource_id="closeButton", class_name="ImageButton"):
            d.tap(find_all(nodes, resource_id="closeButton", class_name="ImageButton")[0])
        elif at_home(nodes):
            return nodes
        elif home and taps < 2:
            d.tap(home[0])
            taps += 1
        elif backs < max_backs and mounted(nodes):
            d.back()
            backs += 1
            taps = 0
        else:
            acted = False
        time.sleep(RESET_ACTED_PAUSE if acted else RESET_IDLE_PAUSE)
    raise UiTimeout(
        tr("accueil introuvable (barre « Accueil » absente)", "home screen not reached (no « Accueil » bar)")
    )


def open_notes_list(d: Device, home: list[Node] | None = None) -> list[Node]:
    """From the home screen, opens the note list (its "Nouvelle note" button shows); returns the list's dump.

    home is the dump of the home screen the caller has just read (as
    reset_to_home returns it): the Notes card is looked for there first,
    then waited for.
    """
    card = find_all(home, regex=HOME_NOTES_CARD) if home else []
    d.tap(card[0] if card else d.wait_for(timeout=10, regex=HOME_NOTES_CARD))
    return d.wait_dump(timeout=10, resource_id=NOTES_ADD_ID)


def open_note(d: Device, title: str) -> Node:
    """From the note list, opens the note named title (its list button's aria-label); returns its title field."""
    tap_in_view(d, desc=OPEN_NOTE_DESC.format(title=title))
    return d.wait_for(timeout=10, resource_id=NOTE_TITLE_ID)


def create_note(d: Device, title: str) -> None:
    """Creates a note titled title from the note list, and waits until it is stored.

    The app stores a new note at its first keystroke; the sync button stays
    disabled until then, so its becoming enabled is the proof of the save.
    title must be ASCII (see textinput); the field is read back and retyped
    when keys were lost (Device.type_checked).
    """
    add = d.wait_for(timeout=10, resource_id=NOTES_ADD_ID, desc=NOTES_ADD_DESC)
    d.tap(add)
    field = d.wait_for(timeout=10, resource_id=NOTE_TITLE_ID)
    d.tap(field)
    d.type_checked(title, {"resource_id": NOTE_TITLE_ID})
    d.hide_keyboard()
    deadline = time.monotonic() + 15
    while True:
        button = sync_button(d)
        if button is not None and button.enabled:
            return
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(
                    "la note n'a pas été enregistrée (bouton de synchro désactivé)",
                    "the note was not saved (sync button disabled)",
                )
            )
        time.sleep(0.5)


def append_to_title(d: Device, suffix: str) -> str:
    """Appends suffix (ASCII) to the open note's title; returns the new title once shown.

    The field is touched at the end of its text and the cursor sent to the
    end (Device.tap_end, Device.move_to_end): a title wraps, and the end
    of a visual line is not the end of the title. A title that does not
    read the old one plus suffix is retyped whole (Device.type_checked).
    """
    field = d.wait_for(timeout=10, resource_id=NOTE_TITLE_ID)
    expected = field.text + suffix
    d.tap_end(field)
    d.wait_keyboard()
    d.move_to_end()
    d.type_checked(suffix, {"resource_id": NOTE_TITLE_ID}, expected=expected)
    d.hide_keyboard()
    return expected


# ── Sync status ───────────────────────────────────────────────────────────


def sync_button(d: Device, nodes: list[Node] | None = None) -> Node | None:
    """The breadcrumb sync button of the open note, or None."""
    nodes = d.dump() if nodes is None else nodes
    found = find_all(nodes, class_name="Button", regex=SYNC_TITLE_RE)
    found = [n for n in found if SYNC_TITLE_RE.match(n.content_desc)]
    return found[0] if found else None


def sync_status(d: Device, nodes: list[Node] | None = None) -> tuple[str, str]:
    """(status, label) of the open note: status is one of SYNC_STATUS_BY_PREFIX's values."""
    button = sync_button(d, nodes)
    if button is None:
        raise UiError(tr("bouton de synchro introuvable (note ouverte ?)", "sync button not found (is a note open?)"))
    for prefix, status in SYNC_STATUS_BY_PREFIX.items():
        if button.content_desc.startswith(prefix):
            return status, button.content_desc
    raise UiError(tr(f"statut inconnu : {button.content_desc!r}", f"unknown status: {button.content_desc!r}"))


def wait_sync_settled(d: Device, timeout: float = 90) -> tuple[str, str]:
    """Waits until the note's status is no longer "syncing"; returns (status, label)."""
    deadline = time.monotonic() + timeout
    while True:
        status, label = sync_status(d)
        if status != "syncing":
            return status, label
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(f"synchro toujours en cours après {timeout:.0f}s", f"still syncing after {timeout:.0f}s")
            )
        time.sleep(1)


def wait_sync_status(d: Device, wanted: set[str], timeout: float = 90) -> tuple[str, str]:
    """Waits until the note's status is in wanted; returns (status, label) or raises UiTimeout."""
    deadline = time.monotonic() + timeout
    last = ("", "")
    while True:
        last = sync_status(d)
        if last[0] in wanted:
            return last
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(
                    f"statut attendu {sorted(wanted)}, lu {last[1]!r} après {timeout:.0f}s",
                    f"status expected {sorted(wanted)}, read {last[1]!r} after {timeout:.0f}s",
                )
            )
        time.sleep(1)


# ── Sync panel ────────────────────────────────────────────────────────────


@dataclass
class PanelServer:
    """One server row of the panel and what follows it, up to the next server."""

    label: str
    checkbox: Node
    selected: bool
    kind_boxes: list[Node]
    texts: list[str]
    project_select: Node | None
    kind_texts: dict[str, list[str]] = field(default_factory=dict)


def open_panel(d: Device) -> None:
    """Opens the sync panel of the open note through ⋮ › Cibles et activités…

    The menu entry opens the panel without pushing, where a short tap on
    the sync button would push a note that already has its targets.
    """
    d.tap(d.wait_for(timeout=10, text=NOTE_MENU_TEXT, class_name="Button"))
    d.tap(d.wait_for(timeout=10, text=NOTE_MENU_SYNC_TARGETS))
    d.wait_for(timeout=15, resource_id=PANEL_TITLE_ID)


def panel_servers(nodes: list[Node]) -> list[PanelServer]:
    """The servers of the open panel, in their order.

    A server row is a CheckBox directly followed by the TextView of its
    label, on the same line and to its right; the kind boxes are the other CheckBoxes up to
    the next server row. A server is selected when kind boxes, the
    activities section or the company choice follow it (the app renders
    them for selected servers only).

    Each kind box is followed by what the app renders for that kind alone
    (its reason, its link, its fields), up to the next kind box: those
    texts are its kind_texts. "Activités et messages" ends the last kind.
    """
    panel = find_all(nodes, resource_id=PANEL_TITLE_ID)
    if not panel:
        raise UiError(tr("panneau de synchro fermé", "sync panel not open"))
    confirm = [n for n in find_all(nodes, text=PANEL_CONFIRM, class_name="Button") if n.index > panel[0].index]
    end = confirm[0].index if confirm else len(nodes)
    body = [n for n in nodes if panel[0].index < n.index < end]
    starts: list[int] = []
    for i, node in enumerate(body[:-1]):
        nxt = body[i + 1]
        same_line = abs(nxt.center[1] - node.center[1]) < (node.bounds[3] - node.bounds[1])
        right_of = nxt.bounds[0] >= node.bounds[2]
        if (
            node.class_name.endswith("CheckBox")
            and nxt.class_name.endswith("TextView")
            and nxt.text
            and same_line
            and right_of
        ):
            starts.append(i)
    servers: list[PanelServer] = []
    for k, start in enumerate(starts):
        stop = starts[k + 1] if k + 1 < len(starts) else len(body)
        segment = body[start + 2 : stop]
        boxes = [n for n in segment if n.class_name.endswith("CheckBox")]
        texts = [n.text for n in segment if n.text]
        selects = [n for n in segment if n.resource_id.startswith("sync-project-")]
        selected = bool(boxes) or PANEL_ACTIVITIES in texts or PANEL_COMPANY in texts
        kind_boxes = boxes[: len(KINDS)]
        servers.append(
            PanelServer(
                body[start + 1].text,
                body[start],
                selected,
                kind_boxes,
                texts,
                selects[0] if selects else None,
                _kind_texts(segment, kind_boxes),
            )
        )
    return servers


def _kind_texts(segment: list[Node], kind_boxes: list[Node]) -> dict[str, list[str]]:
    """The texts after each kind box, up to the next one; the activities label ends the last."""
    result: dict[str, list[str]] = {}
    kind = None
    for node in segment:
        if any(node is box for box in kind_boxes):
            kind = KINDS[len(result)]
            result[kind] = []
        elif node.text == PANEL_ACTIVITIES:
            break
        elif kind is not None and node.text:
            result[kind].append(node.text)
    return result


def kind_unusable(server: PanelServer, kind: str) -> str | None:
    """The reason the panel gives under that kind's box for not using it, else None."""
    for reason in PANEL_UNUSABLE:
        if reason in server.kind_texts.get(kind, []):
            return reason
    return None


def wait_panel_loaded(d: Device, timeout: float = 45) -> list[Node]:
    """Waits until no row of the panel reads "Vérification du serveur…"; returns that dump."""
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        if not find_all(nodes, text=PANEL_LOADING):
            return nodes
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(f"le panneau charge encore après {timeout:.0f}s", f"the panel still loads after {timeout:.0f}s")
            )
        time.sleep(1)


def find_server(servers: list[PanelServer], url: str) -> PanelServer:
    """The one server whose label is url (trailing slash ignored); raises UiError otherwise."""
    wanted = url.rstrip("/")
    found = [s for s in servers if s.label.rstrip("/") == wanted]
    if not found:
        shown = ", ".join(s.label for s in servers) or tr("aucun", "none")
        raise UiError(
            tr(
                f"serveur absent du panneau : {url} (affichés : {shown})",
                f"server not in the panel: {url} (shown: {shown})",
            )
        )
    if len(found) > 1:
        raise UiError(
            tr(
                f"plusieurs applications pour {url} : le choix serait ambigu",
                f"several applications for {url}: the choice would be ambiguous",
            )
        )
    return found[0]


def select_only_server(d: Device, url: str, attempts: int = 6) -> PanelServer:
    """Leaves only the server url selected in the open panel; returns its row, loaded.

    Each tap is followed by a fresh dump: the rows move when a server is
    selected or not.
    """
    for _ in range(attempts):
        nodes = wait_panel_loaded(d)
        servers = panel_servers(nodes)
        target = find_server(servers, url)
        others = [s for s in servers if s is not target and s.selected]
        if others:
            d.tap(others[0].checkbox)
        elif not target.selected:
            d.tap(target.checkbox)
        else:
            return target
        time.sleep(0.8)
    raise UiError(tr(f"impossible de ne garder que {url} sélectionné", f"could not keep only {url} selected"))


def tick_only_task(d: Device, url: str, attempts: int = 6) -> PanelServer:
    """Ticks the Task kind of server url and unticks the opportunity and the invoice.

    A kind is known ticked by the field the app shows under it (see
    KIND_SHOWN_WHEN_TICKED). Raises UiError when the Task kind cannot be
    used on the server (module missing, no create right). Another kind
    that cannot be used has its box disabled and unticked: it is left so.
    """
    for _ in range(attempts):
        target = find_server(panel_servers(wait_panel_loaded(d)), url)
        reason = kind_unusable(target, "task")
        if reason:
            raise UiError(tr(f"cible inutilisable sur {url} : {reason}", f"target unusable on {url}: {reason}"))
        if len(target.kind_boxes) < len(KINDS):
            raise UiError(
                tr(
                    f"cases de types incomplètes : {len(target.kind_boxes)}",
                    f"kind boxes missing: {len(target.kind_boxes)}",
                )
            )
        ticked = {kind: KIND_SHOWN_WHEN_TICKED[kind] in target.texts for kind in KINDS}
        wrong = [k for k in KINDS if ticked[k] != (k == "task")]
        if not wrong:
            return target
        box = target.kind_boxes[KINDS.index(wrong[0])]
        if not box.enabled:
            raise UiError(
                tr(
                    f"case « {wrong[0]} » désactivée : déjà liée ou en file ?",
                    f"box « {wrong[0]} » disabled: already linked or queued?",
                )
            )
        d.tap(box)
        time.sleep(0.8)
    raise UiError(tr("impossible de ne cocher que Tâche", "could not tick « Tâche » only"))


def choose_project(d: Device, server: PanelServer, project: str) -> None:
    """Chooses project in the Task row's select (a native list opens on tap)."""
    if server.project_select is None:
        raise UiError(tr("liste des projets absente", "project select not shown"))
    d.tap(server.project_select)
    item = d.scroll_to(max_swipes=10, text=project)
    d.tap(item)
    d.wait_for(timeout=10, resource_id=PANEL_TITLE_ID)


def confirm_panel(d: Device, timeout: float = 30) -> None:
    """Taps the panel's "Synchroniser" once it is enabled, and waits for the panel to close.

    The breadcrumb's own sync button carries "Synchroniser" as content-desc,
    never as text: matching on text keeps it out.
    """
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        panel = find_all(nodes, resource_id=PANEL_TITLE_ID)
        buttons = [
            n for n in find_all(nodes, text=PANEL_CONFIRM, class_name="Button") if panel and n.index > panel[0].index
        ]
        if buttons and buttons[0].enabled:
            d.tap(buttons[0])
            break
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr("bouton Synchroniser du panneau jamais actif", "the panel's « Synchroniser » button never enabled")
            )
        time.sleep(1)
    d.wait_gone(timeout=timeout, resource_id=PANEL_TITLE_ID)


def cancel_panel(d: Device) -> None:
    """Closes the panel with its "Annuler" button (nothing is recorded)."""
    nodes = d.dump()
    panel = find_all(nodes, resource_id=PANEL_TITLE_ID)
    if not panel:
        return
    cancel = [n for n in find_all(nodes, text=PANEL_CANCEL, class_name="Button") if n.index > panel[0].index]
    if not cancel:
        raise UiError(tr("bouton Annuler du panneau introuvable", "the panel's « Annuler » button not found"))
    d.tap(cancel[0])
    d.wait_gone(timeout=10, resource_id=PANEL_TITLE_ID)


def linked_ids(server: PanelServer) -> list[int]:
    """The record ids the panel reads as "Lié à #N" for server, in kind order."""
    ids = []
    for text in server.texts:
        m = PANEL_LINKED_RE.match(text)
        if m:
            ids.append(int(m.group(1)))
    return ids


def create_and_sync_task(d: Device, url: str, title: str, project: str = "") -> tuple[str, str]:
    """Creates a note titled title and sends it as a task to server url; returns the final status.

    Starts from anywhere in the app, ends on the note with its status
    settled (synced, pending, error or conflict, never "syncing").
    """
    reset_to_home(d)
    open_notes_list(d)
    create_note(d, title)
    open_panel(d)
    select_only_server(d, url)
    server = tick_only_task(d, url)
    if project:
        choose_project(d, server, project)
    confirm_panel(d)
    return wait_sync_settled(d)


# ── Migration history ─────────────────────────────────────────────────────


def read_migration_history(d: Device) -> str:
    """Opens Options › Historique des migrations, returns the dialog's text and closes it with back.

    The history is a native Dialog.alert: its whole text is in
    ``android:id/message``, scrolled or not.
    """
    reset_to_home(d)
    d.tap(d.wait_for(timeout=10, text=NAV_OPTIONS, class_name="TextView"))
    tap_in_view(d, desc=OPTIONS_MIGRATION_HISTORY)
    d.wait_for(timeout=10, resource_id="android:id/alertTitle", text=MIGRATION_DIALOG_TITLE)
    message = d.wait_for(timeout=10, resource_id="android:id/message").text
    d.back()
    d.wait_gone(timeout=10, resource_id="android:id/alertTitle")
    return message


HISTORY_ENTRY_RE = re.compile(r"^\s*\d+\. v(\d+) → v(\d+)\s*$")
HISTORY_DATE_RE = re.compile(r"^Le \d")  # "Le " + toLocaleDateString("fr-FR")


@dataclass
class HistoryEntry:
    """One entry of the migration history dialog."""

    from_version: int
    version: int
    description: str


def history_entries(message: str) -> list[HistoryEntry]:
    """The entries of the history text, in the order shown.

    OptionsMigrationHistoryComponent writes each entry as a header
    ``N. vFROM → vTO`` then, indented, the description, the date, the
    duration and per-table counts; the description is the line right
    after the header (empty when the migration has none).
    """
    lines = message.splitlines()
    entries: list[HistoryEntry] = []
    for i, line in enumerate(lines):
        m = HISTORY_ENTRY_RE.match(line)
        if not m:
            continue
        nxt = lines[i + 1].strip() if i + 1 < len(lines) else ""
        description = "" if (HISTORY_DATE_RE.match(nxt) or HISTORY_ENTRY_RE.match(nxt)) else nxt
        entries.append(HistoryEntry(int(m.group(1)), int(m.group(2)), description))
    return entries
