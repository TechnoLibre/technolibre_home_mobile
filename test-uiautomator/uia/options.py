"""The Options page of ERPLibre Home, grouped in sections, as uiautomator sees it: search, favourites, recents.

Labels are the French texts of ``src/i18n/fr.ts``, key in the comment;
the page is ``src/components/options/options_component.ts`` and its rows
are listed by ``optionsRegistry.ts``. Each row is an ``<li>`` whose HTML id
(the registry id) is its resource-id; a row the search filters out and a
developer row outside developer mode are ``display: none`` and leave the
dump. Developer mode off, « Activer mode dev » (``dev-unlock``) ends
À propos & maintenance; on, the row « Mode développeur » (``developer``),
state « Actif », takes its place and opens the developer page
(``options_developer_component.ts``), which lists each developer tool
with a button « Ouvrir : <title> ». Outside a search, Favoris always shows, with its sort button, and
says how to pin a row while it holds none; Récents shows once a row was
used.

The pure functions (``shown_row_ids``, ``favorites``, ``arranged``,
``recents``, ``sort_mode``, ``arranging``, ``favorites_hint``, ``star``,
``star_pinned``, ``empty_message``, ``alpha_sorted``, ``sort_presses``,
``dev_mode_row``, ``row_texts``, ``developer_tools``, ``turn_off_offer``)
take a dump or data and return data; the others drive the phone. Nothing
here touches a row's own control: a star, the sort and arrange buttons
and the search field only.
"""

from __future__ import annotations

import time
import unicodedata

from . import app, nfc
from .device import Device
from .errors import ScenarioSkipped, UiError, UiTimeout
from .lang import tr
from .nodes import Node, find_all

# ── Labels and ids (src/i18n/fr.ts, options_component.ts) ────────────────

SEARCH_ID = "options-search"  # the search field; options.search.label is its content-desc
SEARCH_EMPTY_PREFIX = "Aucune option ne correspond à"  # options.search.empty: « … « {query} » »
FAVORITES_ID = "options-favorites"  # the favourites, shown outside a search, even empty
FAVORITES_HINT = "Touchez l'étoile d'une ligne pour l'épingler ici."  # options.favorites_empty
RECENTS_ID = "options-recents"  # the recents row, absent while there is none
SORT_ID = "options-favorites-sort"  # the sort button, always beside Favoris
SORT_PREFIX = "Tri : "  # options.sort.label: « Tri : {mode} », the sort button's text
# The mode named in the sort button's text: options.sort.pinned, .alpha, .manual
SORT_MODES = {"Épinglage": "pinned", "Alphabétique": "alpha", "Réordonnable": "manual"}
#: The modes in the order the sort button cycles them.
SORT_CYCLE = ("pinned", "alpha", "manual")
ARRANGE_ID = "options-favorites-arrange"  # « Ranger » / « Terminé », sorted by hand from two favourites on
ARRANGE_LABELS = {"Ranger": False, "Terminé": True}  # options.arrange, .arrange_done: arranging after?
ARRANGE_HINT = "Glissez une poignée ou touchez une flèche pour changer l'ordre."  # options.arrange_hint, under the list to arrange
PIN_LABEL = "Épingler : {title}"  # options.pin: content-desc of the star of a row not pinned
UNPIN_LABEL = "Retirer des favoris : {title}"  # options.unpin: content-desc of the star of a pinned row
# options.moveEarlier, options.moveLater: content-desc of the move buttons of the list to arrange
MOVE_BUTTON_PREFIXES = ("Avancer « ", "Reculer « ")

# Route rows: their link's content-desc is the title; they open a screen and change nothing.
TRANSLATION = "Traduction"  # options.translation
PROCESSES = "Processus"  # options.processes
TRANSCRIPTION = "Transcription audio"  # options.transcription
FEATURES = "Fonctionnalités"  # options.features
CODE = "Code"  # options.code
ERPLIBRE = "ERPLibre"  # options.erplibre
#: Route rows a check may pin or open, in the order tried.
ROUTE_CANDIDATES = (TRANSLATION, PROCESSES, TRANSCRIPTION, FEATURES, CODE, ERPLIBRE)

# Developer mode (dev_unlock component, registry row "developer", developer page)
DEV_UNLOCK_ID = "dev-unlock"  # the unlock row, present only while developer mode is off
DEV_UNLOCK_LABEL = "Activer mode dev"  # button.unlock_dev_mode: its button's text
DEVELOPER_ID = "developer"  # the developer row, shown only while developer mode is on
DEVELOPER_TITLE = "Mode développeur"  # options.developer: the row link's content-desc
DEV_MODE_ON = "Actif"  # options.status.dev_mode_on: the developer row's state
DEVELOPER_TOOLS_TITLE = "Outils offerts"  # developer.tools_title: the page's list heading
OPEN_TOOL_PREFIX = "Ouvrir : "  # developer.open_label: « Ouvrir : {title} », each tool's button
TURN_OFF_LABEL = "Désactiver le mode développeur"  # developer.turn_off: the turn-off button
# developer.build_always_on: in a development build, said in place of the turn-off button
BUILD_ALWAYS_ON_PREFIX = "Cette version est construite pour le développement"
DATABASE_TITLE = "Base de données"  # options.database: the one tool of every build

# Registry ids of rows the search check looks for (resource-ids)
ROW_QR = "qr"  # « QR code »
ROW_LANGUAGE = "language"  # « Langue »
ROW_KEEP_AWAKE = "keep-awake"  # « Mise en veille », keywords « écran allumé… »

#: Seconds a change of the page (a search, a star, the sort button) is waited for.
SETTLE = 10.0


# ── Pure helpers ─────────────────────────────────────────────────────────


def descendants(nodes: list[Node], parent: Node) -> list[Node]:
    """The nodes under parent in the dump, in document order."""
    out = []
    for n in nodes[parent.index + 1 :]:
        if n.depth <= parent.depth:
            break
        out.append(n)
    return out


def _container(nodes: list[Node], resource_id: str) -> Node | None:
    found = find_all(nodes, resource_id=resource_id)
    return found[0] if found else None


def shown_row_ids(nodes: list[Node], ids: tuple[str, ...] | list[str]) -> list[str]:
    """Those of ids that a node of the dump carries as its resource-id, in the order of ids."""
    present = {n.resource_id for n in nodes}
    return [i for i in ids if i in present]


def _shortcuts(nodes: list[Node], resource_id: str) -> list[str]:
    """The titles of the shortcuts in a favourites or recents row, in order; [] without the row."""
    box = _container(nodes, resource_id)
    if box is None:
        return []
    return [
        n.content_desc
        for n in descendants(nodes, box)
        if n.class_name.endswith("Button")
        and n.content_desc
        and n.resource_id not in (SORT_ID, ARRANGE_ID)
        and not n.content_desc.startswith(MOVE_BUTTON_PREFIXES)
    ]


def favorites(nodes: list[Node]) -> list[str]:
    """The titles of the favourites shown as shortcuts, in order; [] while they are arranged."""
    return _shortcuts(nodes, FAVORITES_ID)


def arranged(nodes: list[Node]) -> list[str]:
    """The titles of the list to arrange, in order, read from its « Avancer » buttons; [] outside it."""
    box = _container(nodes, FAVORITES_ID)
    if box is None:
        return []
    prefix = MOVE_BUTTON_PREFIXES[0]
    return [
        n.content_desc[len(prefix) : -len(" »")]
        for n in descendants(nodes, box)
        if n.content_desc.startswith(prefix) and n.content_desc.endswith(" »")
    ]


def arranging(nodes: list[Node]) -> bool | None:
    """Whether the favourites show as the list to arrange, from the arrange button; None without it."""
    box = _container(nodes, ARRANGE_ID)
    if box is None:
        return None
    return ARRANGE_LABELS.get((box.text or box.content_desc).strip())


def favorites_hint(nodes: list[Node]) -> bool:
    """Whether Favoris says how to pin a row: it holds none."""
    return bool(find_all(nodes, contains=FAVORITES_HINT))


def recents(nodes: list[Node]) -> list[str]:
    """The titles of the recents, most recent first."""
    return _shortcuts(nodes, RECENTS_ID)


def sort_mode(nodes: list[Node]) -> str | None:
    """The favourites' sort mode the button shows ("pinned", "alpha", "manual"), or None without the button."""
    box = _container(nodes, SORT_ID)
    if box is None:
        return None
    label = (box.text or box.content_desc).strip()
    return SORT_MODES.get(label.removeprefix(SORT_PREFIX).strip())


def star(nodes: list[Node], title: str) -> Node | None:
    """The star of the row titled title, pinned or not, or None when the row is not in the dump."""
    for label in (PIN_LABEL, UNPIN_LABEL):
        found = find_all(nodes, desc=label.format(title=title))
        if found:
            return found[0]
    return None


def star_pinned(node: Node) -> bool:
    """Whether a star says its row is pinned: its label offers to remove it from the favourites."""
    return node.content_desc.startswith(UNPIN_LABEL.split("{", 1)[0])


def empty_message(nodes: list[Node]) -> str | None:
    """The « no option matches » line, or None while some row matches."""
    for n in nodes:
        if n.text.startswith(SEARCH_EMPTY_PREFIX):
            return n.text
    return None


def _fold(text: str) -> str:
    """Text without case or accents: how the page's sort by name compares titles."""
    return "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c)).casefold()


def alpha_sorted(titles: list[str]) -> bool:
    """Whether titles are in the page's order by name (case and accents aside)."""
    keys = [_fold(t) for t in titles]
    return keys == sorted(keys)


def sort_presses(start: str, wanted: str) -> int:
    """How many touches of the sort button go from mode start to mode wanted."""
    return (SORT_CYCLE.index(wanted) - SORT_CYCLE.index(start)) % len(SORT_CYCLE)


def dev_mode_row(nodes: list[Node]) -> str | None:
    """Which developer mode row the Options dump holds: "locked", "on", or None for neither or both."""
    unlock = bool(find_all(nodes, resource_id=DEV_UNLOCK_ID))
    developer = bool(find_all(nodes, resource_id=DEVELOPER_ID))
    if unlock == developer:
        return None
    return "on" if developer else "locked"


def row_texts(nodes: list[Node], resource_id: str) -> list[str]:
    """The texts and content-descs under the row of resource_id, in order; [] without the row."""
    row = _container(nodes, resource_id)
    if row is None:
        return []
    return [n.label for n in descendants(nodes, row) if n.label]


def developer_tools(nodes: list[Node]) -> list[str]:
    """The titles of the tools the developer page lists, from their « Ouvrir : … » buttons, in order."""
    return [
        n.content_desc[len(OPEN_TOOL_PREFIX) :]
        for n in nodes
        if n.content_desc.startswith(OPEN_TOOL_PREFIX) and len(n.content_desc) > len(OPEN_TOOL_PREFIX)
    ]


def turn_off_offer(nodes: list[Node]) -> str | None:
    """How the developer page offers to turn the mode off: "button", "build" (always on), or None."""
    if find_all(nodes, contains=TURN_OFF_LABEL):
        return "button"
    if find_all(nodes, contains=BUILD_ALWAYS_ON_PREFIX):
        return "build"
    return None


# ── Phone ────────────────────────────────────────────────────────────────


def open_page(d: Device, home: list[Node] | None = None) -> list[Node]:
    """From anywhere: the Options page, until its search field shows; returns that dump."""
    nfc.open_options(d, home)
    return d.wait_dump(timeout=SETTLE, resource_id=SEARCH_ID)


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


def search(d: Device, query: str) -> list[Node]:
    """Types query (ASCII) into the search field, emptied first, keyboard closed; returns the dump after."""
    field = app.tap_in_view(d, resource_id=SEARCH_ID)
    d.clear_focused(len(field.text))
    d.type_checked(query, {"resource_id": SEARCH_ID})
    d.hide_keyboard()
    return d.dump()


def clear_search(d: Device) -> list[Node]:
    """Empties the search field, keyboard closed; returns the dump once no row is filtered out."""
    field = app.tap_in_view(d, resource_id=SEARCH_ID)
    d.clear_focused(len(field.text))
    d.hide_keyboard()
    return _wait(
        d,
        lambda nodes: empty_message(nodes) is None and bool(shown_row_ids(nodes, (ROW_LANGUAGE,))),
        ("la page ne revient pas après la recherche vidée", "the page does not come back once the search is emptied"),
    )


def toggle_star(d: Device, title: str, pinned_after: bool) -> list[Node]:
    """Touches the star of the row titled title; returns the dump once the favourites show it pinned_after."""
    label = PIN_LABEL if pinned_after else UNPIN_LABEL
    app.tap_in_view(d, desc=label.format(title=title))
    return _wait(
        d,
        lambda nodes: (title in favorites(nodes)) == pinned_after,
        (
            f"« {title} » {'absent des' if pinned_after else 'encore dans les'} favoris",
            f"« {title} » {'missing from' if pinned_after else 'still in'} the favourites",
        ),
    )


def cycle_sort(d: Device) -> list[Node]:
    """Touches the sort button once; returns the dump once its text names the next mode."""
    nodes = d.dump()
    before = sort_mode(nodes)
    if before is None:
        raise UiError(tr("bouton de tri absent", "sort button missing"))
    app.tap_in_view(d, nodes=nodes, resource_id=SORT_ID)
    after = SORT_CYCLE[(SORT_CYCLE.index(before) + 1) % len(SORT_CYCLE)]
    return _wait(
        d,
        lambda n: sort_mode(n) == after,
        (f"le tri ne passe pas à « {after} »", f"the sort does not move to « {after} »"),
    )


def toggle_arrange(d: Device, arranging_after: bool) -> list[Node]:
    """Touches « Ranger » or « Terminé »; returns the dump once the favourites show as arranging_after says."""
    nodes = d.dump()
    if arranging(nodes) is None:
        raise UiError(tr("bouton « Ranger » absent", "« Ranger » button missing"))
    app.tap_in_view(d, nodes=nodes, resource_id=ARRANGE_ID)
    return _wait(
        d,
        lambda n: arranging(n) is arranging_after and bool(find_all(n, contains=ARRANGE_HINT)) == arranging_after,
        (
            f"les favoris ne passent pas {'à la liste à ranger' if arranging_after else 'aux pastilles'}",
            f"the favourites do not turn {'into the list to arrange' if arranging_after else 'back into chips'}",
        ),
    )


def unpinned_candidates(nodes: list[Node], count: int) -> list[str]:
    """The first count route rows of ROUTE_CANDIDATES that are not favourites; ScenarioSkipped when fewer."""
    pinned = set(favorites(nodes))
    free = [t for t in ROUTE_CANDIDATES if t not in pinned]
    if len(free) < count:
        raise ScenarioSkipped(
            tr(
                f"moins de {count} lignes candidates hors des favoris",
                f"fewer than {count} candidate rows outside the favourites",
            )
        )
    return free[:count]


def open_row(d: Device, title: str) -> list[Node]:
    """Touches the route row titled title (or its shortcut); returns the dump once the Options page is left."""
    app.tap_in_view(d, desc=title)
    return _wait(
        d,
        lambda nodes: not find_all(nodes, resource_id=SEARCH_ID),
        (f"« {title} » n'ouvre pas son écran", f"« {title} » does not open its screen"),
    )


def open_developer_page(d: Device) -> list[Node]:
    """Touches the row « Mode développeur »; returns the dump once the developer page lists its tools."""
    app.tap_in_view(d, desc=DEVELOPER_TITLE)

    def ready(nodes: list[Node]) -> bool:
        return bool(find_all(nodes, contains=DEVELOPER_TOOLS_TITLE)) and not find_all(nodes, resource_id=SEARCH_ID)

    return _wait(d, ready, ("la page Mode développeur ne s'ouvre pas", "the developer mode page does not open"))


def back_to_page(d: Device) -> list[Node]:
    """The back key from a screen opened from Options; returns the dump once the Options page is back."""
    d.back()
    return d.wait_dump(timeout=SETTLE, resource_id=SEARCH_ID)
