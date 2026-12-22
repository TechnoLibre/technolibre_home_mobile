"""Options › Personnaliser l'accueil, and the home page it lays out.

The page (``src/components/options/home/options_home_component.ts``,
route ``/options/home``) lists the home shortcuts in their order, one row
each: a switch ``<input role=switch id="home-custom-switch-<id>">``, then
« Monter « <nom> » » and « Descendre « <nom> » » buttons, named by their
aria-label. The home page (``home_component.ts``) shows the switched-on
shortcuts in that order, each a button ``id="home-shortcut-<id>"``; the
« Téléphone » one only while the app holds the dialer role.

An own shortcut (« Ajouter un raccourci ») has no switch: its row has a
« Retirer « <nom> » de l'accueil » button, and its home card the id
``home-shortcut-<kind>:<target>``. The picker that adds one has a button
per kind ``id="home-custom-kind-<kind>"``, a search field
``id="home-custom-search"`` and a button per target
``id="home-custom-pick-<target>"``.

Each information card has a switch ``id="home-custom-widget-<id>"`` on
the page; on the home page, a card switched on shows its last button
``id="home-widget-<id>-go"``, in the cards' fixed order.

The page at start is a radio per page ``id="home-custom-start-<page>"``;
the app opens on it when started again, its process stopped first.

A uiautomator dump of some WebViews gives the switches no state
(``checkable="false"``): switch_states then returns None, and only a DOM
read of a debug build tells them.

The pure functions (page_order, switch_states, home_order, own_cards,
expected_home, move_label, widget_states, home_widgets, expected_widgets,
start_page, shows_page) take a dump or data and return data; the others
drive the phone. tap_switch, tap_move, add_own, remove_own,
tap_widget_switch and tap_start change the stored home layout;
relaunch stops the app's process and starts it again, wait_page waits
for the page at start.
"""

from __future__ import annotations

import time

from . import app, options
from .device import Device
from .errors import UiError, UiTimeout
from .lang import tr
from .nodes import Node, find_all

# ── Labels (src/i18n/fr.ts) ──────────────────────────────────────────────

ROW_TITLE = "Personnaliser l'accueil"  # home_custom.title: the Options row and the page's title
SEARCH = "accueil"  # typed into the Options search, ASCII: a keyword of the row
SWITCH_PREFIX = "home-custom-switch-"  # the switches' DOM ids, then the shortcut's id
CARD_PREFIX = "home-shortcut-"  # the home cards' DOM ids, then the shortcut's id
MOVE_UP = "Monter « {name} »"  # home_custom.move_up
MOVE_DOWN = "Descendre « {name} »"  # home_custom.move_down
ADD_ID = "home-custom-add"  # the button that opens the picker
KIND_PREFIX = "home-custom-kind-"  # the picker's kind buttons, then the kind
SEARCH_ID = "home-custom-search"  # the picker's search field
PICK_PREFIX = "home-custom-pick-"  # the picker's targets, then the target
REMOVE = "Retirer « {name} » de l'accueil"  # home_custom.own.remove
WIDGET_SWITCH_PREFIX = "home-custom-widget-"  # the cards' switches, then the card's id
WIDGET_PREFIX, WIDGET_SUFFIX = "home-widget-", "-go"  # a home card's last button: prefix, card id, suffix
START_PREFIX = "home-custom-start-"  # the radios of the page at start, then the page

#: The name of each shortcut on the page (home_shortcuts.ts), in the default order.
NAMES = {
    "notes": "Notes",
    "new": "Nouvelle",
    "calendar": "Calendrier",
    "map": "Cartes",
    "servers": "Serveurs",
    "chat": "Clavardage",
    "odoo": "Odoo",
    "phone": "Téléphone",
    "media": "Médias",
}
#: The information cards (homePrefs.ts HOME_WIDGET_IDS), in their order on the home page, and their titles (fr.ts).
WIDGETS = {
    "event": "Prochain événement",
    "sync": "Synchronisation",
    "unread": "Messages non lus",
    "device": "Appareil et sécurité",
}
#: The pages at start (homePrefs.ts START_PAGES), in the page's order, and their names (fr.ts).
START_PAGES = {
    "home": "Accueil",
    "notes": "Notes",
    "chat": "Clavardage",
    "calendar": "Calendrier",
    "map": "Cartes",
    "services": "Services",
}
#: Seconds the page or the home page is given to show a change.
SETTLE = 8.0


# ── Pure helpers ─────────────────────────────────────────────────────────


def _bare(resource_id: str) -> str:
    """The DOM id of a resource-id, without the ``<package>:id/`` a uiautomator dump may put before it."""
    return resource_id.split(":id/", 1)[-1]


def _ids(nodes: list[Node], prefix: str) -> list[Node]:
    """The nodes whose resource-id is prefix then a shortcut id, in document order, each id once."""
    seen: set[str] = set()
    out: list[Node] = []
    for n in nodes:
        rid = _bare(n.resource_id)
        key = rid[len(prefix) :] if rid.startswith(prefix) else ""
        if key in NAMES and key not in seen:
            seen.add(key)
            out.append(n)
    return out


def page_order(nodes: list[Node]) -> list[str]:
    """The shortcut ids in the page's order, as its switches list them; [] when the page is not shown."""
    return [_bare(n.resource_id)[len(SWITCH_PREFIX) :] for n in _ids(nodes, SWITCH_PREFIX)]


def switch_states(nodes: list[Node]) -> dict[str, bool] | None:
    """Each shortcut's switch, on or off; None without the switches or when one gives no state."""
    switches = _ids(nodes, SWITCH_PREFIX)
    if not switches or not all(n.checkable for n in switches):
        return None
    return {_bare(n.resource_id)[len(SWITCH_PREFIX) :]: n.checked for n in switches}


def home_order(nodes: list[Node]) -> list[str]:
    """The shortcut ids of the home cards, in the order shown."""
    return [_bare(n.resource_id)[len(CARD_PREFIX) :] for n in _ids(nodes, CARD_PREFIX)]


def own_cards(nodes: list[Node]) -> list[str]:
    """The ids of the home cards of own shortcuts (``<kind>:<target>``), in the order shown, each once."""
    out: list[str] = []
    for n in nodes:
        rid = _bare(n.resource_id)
        key = rid[len(CARD_PREFIX) :] if rid.startswith(CARD_PREFIX) else ""
        if ":" in key and key not in out:
            out.append(key)
    return out


def expected_home(order: list[str], states: dict[str, bool], dialer: bool) -> list[str]:
    """The cards the home page shows for the page's order and switches: « Téléphone » only with the dialer role."""
    return [i for i in order if states.get(i) and (i != "phone" or dialer)]


def home_matches(shown: list[str], order: list[str], states: dict[str, bool]) -> bool:
    """Whether the home cards are those of the page, with or without « Téléphone » (the dialer role is not read)."""
    return shown in (expected_home(order, states, True), expected_home(order, states, False))


def widget_states(nodes: list[Node]) -> dict[str, bool] | None:
    """Each information card's switch, on or off; None unless every card's switch is there with a state."""
    states: dict[str, bool] = {}
    for n in nodes:
        rid = _bare(n.resource_id)
        key = rid[len(WIDGET_SWITCH_PREFIX) :] if rid.startswith(WIDGET_SWITCH_PREFIX) else ""
        if key in WIDGETS and key not in states:
            if not n.checkable:
                return None
            states[key] = n.checked
    return states if len(states) == len(WIDGETS) else None


def home_widgets(nodes: list[Node]) -> list[str]:
    """The ids of the information cards the home page shows, in the order shown, each once."""
    out: list[str] = []
    for n in nodes:
        rid = _bare(n.resource_id)
        if rid.startswith(WIDGET_PREFIX) and rid.endswith(WIDGET_SUFFIX):
            key = rid[len(WIDGET_PREFIX) : -len(WIDGET_SUFFIX)]
            if key in WIDGETS and key not in out:
                out.append(key)
    return out


def expected_widgets(states: dict[str, bool]) -> list[str]:
    """The cards the home page shows for the page's switches, in their fixed order."""
    return [w for w in WIDGETS if states.get(w)]


def start_page(nodes: list[Node]) -> str | None:
    """The page at start the radios read; None unless every radio is there with a state and one alone is checked."""
    states: dict[str, bool] = {}
    for n in nodes:
        rid = _bare(n.resource_id)
        key = rid[len(START_PREFIX) :] if rid.startswith(START_PREFIX) else ""
        if key in START_PAGES and key not in states:
            if not n.checkable:
                return None
            states[key] = n.checked
    checked = [k for k, on in states.items() if on]
    return checked[0] if len(states) == len(START_PAGES) and len(checked) == 1 else None


def shows_page(nodes: list[Node], page: str) -> bool:
    """Whether the dump shows the page at start page: the home screen, or the note list and its add button."""
    if page == "home":
        return app.at_home(nodes)
    if page == "notes":
        return bool(find_all(nodes, resource_id=app.NOTES_ADD_ID)) and not find_all(nodes, resource_id=app.HOME_ID)
    raise ValueError(page)


def move_label(shortcut: str, up: bool) -> str:
    """The aria-label of the shortcut's Monter (up) or Descendre button."""
    return (MOVE_UP if up else MOVE_DOWN).format(name=NAMES[shortcut])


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


def open_page(d: Device) -> list[Node]:
    """From anywhere: Options searched for « accueil », the row « Personnaliser l'accueil » touched; the page's dump."""
    options.open_page(d, app.reset_to_home(d))
    options.search(d, SEARCH)
    options.open_row(d, ROW_TITLE)
    return _wait(
        d,
        lambda nodes: len(page_order(nodes)) == len(NAMES),
        (f"« {ROW_TITLE} » n'affiche pas ses raccourcis", f"« {ROW_TITLE} » does not show its shortcuts"),
    )


def tap_switch(d: Device, shortcut: str, before: bool) -> list[Node]:
    """Touches the shortcut's switch, found on before; returns the dump once it reads the other state."""
    app.tap_in_view(d, resource_id=SWITCH_PREFIX + shortcut)

    def flipped(nodes: list[Node]) -> bool:
        states = switch_states(nodes)
        return states is not None and states.get(shortcut) is (not before)

    return _wait(
        d,
        flipped,
        (f"l'interrupteur « {NAMES[shortcut]} » ne bascule pas", f"the « {NAMES[shortcut]} » switch does not flip"),
    )


def tap_move(d: Device, shortcut: str, up: bool) -> list[Node]:
    """Touches the shortcut's Monter (up) or Descendre button; returns the dump once its place changed by one."""
    before = page_order(d.dump())
    if shortcut not in before:
        raise UiError(tr(f"« {NAMES[shortcut]} » absent de la page", f"« {NAMES[shortcut]} » not on the page"))
    want = before.index(shortcut) + (-1 if up else 1)
    app.tap_in_view(d, desc=move_label(shortcut, up))
    return _wait(
        d,
        lambda nodes: shortcut in page_order(nodes) and page_order(nodes).index(shortcut) == want,
        (f"« {NAMES[shortcut]} » ne change pas de place", f"« {NAMES[shortcut]} » does not move"),
    )


def add_own(d: Device, kind: str, target: str, query: str) -> list[Node]:
    """On the page: the picker opened, kind chosen, query (ASCII) typed, target touched.

    Returns the dump once the picker has closed.
    """
    app.tap_in_view(d, resource_id=ADD_ID)
    app.tap_in_view(d, resource_id=KIND_PREFIX + kind)
    field = app.tap_in_view(d, resource_id=SEARCH_ID)
    d.clear_focused(len(field.text))
    d.type_checked(query, {"resource_id": SEARCH_ID})
    d.hide_keyboard()
    app.tap_in_view(d, resource_id=PICK_PREFIX + target)
    return _wait(
        d,
        lambda nodes: bool(find_all(nodes, resource_id=ADD_ID)) and not find_all(nodes, resource_id=SEARCH_ID),
        (f"« {target} » n'est pas ajouté", f"« {target} » is not added"),
    )


def remove_own(d: Device, name: str) -> list[Node]:
    """On the page: the remove button of the own shortcut named name touched; the dump once it is gone."""
    label = REMOVE.format(name=name)
    app.tap_in_view(d, desc=label)
    return _wait(
        d,
        lambda nodes: not find_all(nodes, desc=label),
        (f"« {name} » n'est pas retiré", f"« {name} » is not removed"),
    )


def tap_widget_switch(d: Device, widget: str, before: bool) -> list[Node]:
    """Touches the information card's switch, found on before; returns the dump once it reads the other state."""
    app.tap_in_view(d, resource_id=WIDGET_SWITCH_PREFIX + widget)

    def flipped(nodes: list[Node]) -> bool:
        states = widget_states(nodes)
        return states is not None and states.get(widget) is (not before)

    return _wait(
        d,
        flipped,
        (f"l'interrupteur « {WIDGETS[widget]} » ne bascule pas", f"the « {WIDGETS[widget]} » switch does not flip"),
    )


def tap_start(d: Device, page: str) -> list[Node]:
    """On the page: the radio of the page at start page touched; returns the dump once it reads checked."""
    app.tap_in_view(d, resource_id=START_PREFIX + page)
    return _wait(
        d,
        lambda nodes: start_page(nodes) == page,
        (f"« {START_PAGES[page]} » n'est pas choisie", f"« {START_PAGES[page]} » is not chosen"),
    )


def relaunch(d: Device, timeout: float = 60) -> list[Node]:
    """Stops the app's process and starts it again; returns the first dump of its mounted interface."""
    d.force_stop()
    time.sleep(1)
    d.launch()
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        if app.mounted(nodes):
            return nodes
        if time.monotonic() > deadline:
            raise UiTimeout(tr(f"l'app ne démarre pas en {timeout:.0f}s", f"the app does not start in {timeout:.0f}s"))
        time.sleep(0.5)


def wait_page(d: Device, page: str) -> list[Node]:
    """Dumps until the page at start page shows (shows_page); UiTimeout after SETTLE seconds."""
    return _wait(
        d,
        lambda nodes: shows_page(nodes, page),
        (f"« {START_PAGES[page]} » n'est pas affichée", f"« {START_PAGES[page]} » is not shown"),
    )
