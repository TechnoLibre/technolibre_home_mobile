"""Options › Personnaliser l'accueil: shortcut, order, own one, card, page at start; home page following; put back.

Each check opens the page from the home screen (Options, the search
« accueil », the row « Personnaliser l'accueil ») and may fail alone:

- ``page``: the page lists the eight shortcuts, each with its switch;
  their order and states are read and kept. Without the states (a
  uiautomator dump that gives the switches none, on a release build) the
  checks after it are skipped, so the phone is never left on a layout
  the scenario cannot undo;
- ``nouvelle_basculee``: the switch of « Nouvelle » touched reads the
  other state; the home page then shows the cards of the switched-on
  shortcuts in the page's order (« Téléphone » with or without: the
  dialer role is not read); the switch touched back, the home page shows
  the starting cards again;
- ``ordre``: « Descendre » of the first shortcut swaps it with the
  second; the home page follows that order; « Monter » brings it back;
- ``raccourci_a_soi``: « Ajouter un raccourci », the kind « Page
  d'Options », the search « langue », the target « Langue »: the home
  page shows its card after the others, the built-in ones unchanged;
  its « Retirer » button takes it off again. Skipped when the home page
  already holds that shortcut, which then stays;
- ``carte_info``: the switch of the card « Appareil et sécurité »
  touched reads the other state; the home page then shows the cards
  switched on, in their fixed order; the switch touched back, the home
  page shows the starting cards again. Skipped when the dump gives the
  cards' switches no state;
- ``page_demarrage``: the radio « Notes » of « Page au démarrage »
  touched (« Accueil » when « Notes » is the one checked) reads
  checked; the app, its process stopped and started again, opens on
  that page; the page read on opening is chosen again. Skipped when the
  dump gives the radios no state.

The switches, the order, the own shortcut and the page at start are put
back in a ``finally``, or a ``À LA MAIN :`` line says what to restore.
Writes: the stored home layout (``home_layout``), left as found; the app
is stopped once and started again. No note, nothing sent to a server.
"""

from __future__ import annotations

import time

from uia import app, home_custom
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr

NAME = "home_custom"
TITLE = (
    "Personnaliser l'accueil : raccourci affiché, ordre, raccourci à soi, carte, page au démarrage, remis",
    "Customise the home page: shortcut shown, order, own shortcut, card, page at start, put back",
)

CHECKS = ("page", "nouvelle_basculee", "ordre", "raccourci_a_soi", "carte_info", "page_demarrage")
#: The shortcut the switch check touches: hidden by default, so a fresh phone shows it for the check's length only.
SHORTCUT = "new"
#: The own shortcut the add check makes: a row of Options every build has, its search word and its name (fr.ts).
OWN_KIND, OWN_TARGET, OWN_QUERY, OWN_NAME = "options", "language", "langue", "Langue"
OWN_ID = f"{OWN_KIND}:{OWN_TARGET}"
#: The information card the switch check touches: off by default, its reads cost nothing off a phone either.
WIDGET = "device"
#: The page at start the check chooses, and the one it chooses when the user's is already that one.
START, START_ELSE = "notes", "home"


class HomeCustomRun:
    """One run: the order and the switches read on opening, and what the run changed."""

    def __init__(self, ctx):
        self.ctx = ctx
        self.order: list[str] | None = None
        self.states: dict[str, bool] | None = None
        self.switched = False
        self.moved: str | None = None
        self.added = False
        self.widgets: dict[str, bool] | None = None
        self.widget_switched = False
        self.start: str | None = None
        self.start_changed = False

    def check_home(self, order: list[str], states: dict[str, bool]) -> None:
        """The home page shows the switched-on shortcuts of the page, in its order; UiError otherwise."""
        shown = home_custom.home_order(app.reset_to_home(self.ctx.device))
        if not home_custom.home_matches(shown, order, states):
            want = home_custom.expected_home(order, states, False)
            raise UiError(tr(f"accueil : {shown}, attendu {want}", f"home page: {shown}, expected {want}"))
        self.ctx.log(tr(f"accueil : {shown}", f"home page: {shown}"))

    def read_page(self) -> None:
        nodes = home_custom.open_page(self.ctx.device)
        self.order = home_custom.page_order(nodes)
        self.ctx.log(tr(f"ordre : {self.order}", f"order: {self.order}"))
        self.states = home_custom.switch_states(nodes)
        if self.states is None:
            raise ScenarioSkipped(
                tr(
                    "état des interrupteurs illisible : lecture DOM requise (APK de débogage, UIA_FAST_DUMP actif)",
                    "switch states unreadable: needs the DOM read (debug APK, UIA_FAST_DUMP on)",
                )
            )
        self.ctx.log(tr(f"interrupteurs : {self.states}", f"switches: {self.states}"))

    def _ready(self) -> tuple[list[str], dict[str, bool]]:
        if self.order is None or self.states is None:
            raise ScenarioSkipped(tr("page n'a pas abouti", "page did not complete"))
        return self.order, self.states

    def toggle(self) -> None:
        order, states = self._ready()
        d = self.ctx.device
        before = states[SHORTCUT]
        home_custom.open_page(d)
        home_custom.tap_switch(d, SHORTCUT, before)
        self.switched = True
        self.check_home(order, {**states, SHORTCUT: not before})
        home_custom.open_page(d)
        home_custom.tap_switch(d, SHORTCUT, not before)
        self.switched = False
        self.check_home(order, states)

    def reorder(self) -> None:
        order, states = self._ready()
        d = self.ctx.device
        first = order[0]
        home_custom.open_page(d)
        home_custom.tap_move(d, first, up=False)
        self.moved = first
        swapped = [order[1], order[0], *order[2:]]
        self.check_home(swapped, states)
        home_custom.open_page(d)
        home_custom.tap_move(d, first, up=True)
        self.moved = None
        self.check_home(order, states)

    def own_shortcut(self) -> None:
        order, states = self._ready()
        d = self.ctx.device
        if OWN_ID in home_custom.own_cards(app.reset_to_home(d)):
            raise ScenarioSkipped(
                tr(
                    f"« {OWN_NAME} » déjà sur l'accueil : laissé tel quel",
                    f"« {OWN_NAME} » already on the home page: left as is",
                )
            )
        home_custom.open_page(d)
        home_custom.add_own(d, OWN_KIND, OWN_TARGET, OWN_QUERY)
        self.added = True
        self.check_home(order, states)
        owns = home_custom.own_cards(d.dump())
        if not owns or owns[-1] != OWN_ID:
            raise UiError(
                tr(
                    f"raccourcis à soi : {owns}, « {OWN_ID} » attendu en dernier",
                    f"own shortcuts: {owns}, « {OWN_ID} » expected last",
                )
            )
        home_custom.open_page(d)
        home_custom.remove_own(d, OWN_NAME)
        self.added = False
        if OWN_ID in home_custom.own_cards(app.reset_to_home(d)):
            raise UiError(tr(f"« {OWN_NAME} » toujours sur l'accueil", f"« {OWN_NAME} » still on the home page"))
        self.ctx.log(tr(f"« {OWN_NAME} » ajouté puis retiré", f"« {OWN_NAME} » added then removed"))

    def check_widgets(self, states: dict[str, bool]) -> None:
        """The home page shows the cards switched on, in their order; UiError otherwise."""
        want = home_custom.expected_widgets(states)
        deadline = time.monotonic() + home_custom.SETTLE
        while True:
            shown = home_custom.home_widgets(app.reset_to_home(self.ctx.device))
            if shown == want:
                break
            if time.monotonic() > deadline:
                raise UiError(tr(f"cartes : {shown}, attendu {want}", f"cards: {shown}, expected {want}"))
            time.sleep(0.5)
        self.ctx.log(tr(f"cartes : {shown}", f"cards: {shown}"))

    def info_card(self) -> None:
        self._ready()
        d = self.ctx.device
        states = home_custom.widget_states(home_custom.open_page(d))
        if states is None:
            raise ScenarioSkipped(
                tr(
                    "état des interrupteurs des cartes illisible : lecture DOM requise",
                    "the cards' switch states are unreadable: needs the DOM read",
                )
            )
        self.widgets = states
        self.ctx.log(tr(f"cartes activées : {states}", f"cards switched on: {states}"))
        before = states[WIDGET]
        home_custom.tap_widget_switch(d, WIDGET, before)
        self.widget_switched = True
        self.check_widgets({**states, WIDGET: not before})
        home_custom.open_page(d)
        home_custom.tap_widget_switch(d, WIDGET, not before)
        self.widget_switched = False
        self.check_widgets(states)

    def start_page(self) -> None:
        self._ready()
        d = self.ctx.device
        start = home_custom.start_page(home_custom.open_page(d))
        if start is None:
            raise ScenarioSkipped(
                tr(
                    "état des boutons « Page au démarrage » illisible : lecture DOM requise",
                    "the « Page at start » radios' state is unreadable: needs the DOM read",
                )
            )
        self.start = start
        target = START if start != START else START_ELSE
        self.ctx.log(tr(f"page au démarrage : {start}, essai : {target}", f"page at start: {start}, trying: {target}"))
        home_custom.tap_start(d, target)
        self.start_changed = True
        home_custom.relaunch(d)
        home_custom.wait_page(d, target)
        self.ctx.log(tr(f"redémarrée sur « {target} »", f"started again on « {target} »"))
        home_custom.open_page(d)
        home_custom.tap_start(d, start)
        self.start_changed = False

    def put_back(self) -> None:
        """Touches the switch back and moves the shortcut back when a check stopped midway; À LA MAIN on failure."""
        d, ctx = self.ctx.device, self.ctx
        if not (self.switched or self.moved is not None or self.added or self.widget_switched or self.start_changed):
            return
        try:
            nodes = home_custom.open_page(d)
            if self.switched and self.states is not None:
                now = home_custom.switch_states(nodes) or {}
                if now.get(SHORTCUT) is not self.states[SHORTCUT]:
                    home_custom.tap_switch(d, SHORTCUT, not self.states[SHORTCUT])
                self.switched = False
            if self.moved is not None and self.order is not None:
                if home_custom.page_order(d.dump()).index(self.moved) != self.order.index(self.moved):
                    home_custom.tap_move(d, self.moved, up=True)
                self.moved = None
            if self.added:
                home_custom.remove_own(d, OWN_NAME)
                self.added = False
            if self.widget_switched and self.widgets is not None:
                now = home_custom.widget_states(d.dump()) or {}
                if now.get(WIDGET) is not self.widgets[WIDGET]:
                    home_custom.tap_widget_switch(d, WIDGET, not self.widgets[WIDGET])
                self.widget_switched = False
            if self.start_changed and self.start is not None:
                if home_custom.start_page(d.dump()) != self.start:
                    home_custom.tap_start(d, self.start)
                self.start_changed = False
            ctx.log(tr("accueil remis comme trouvé", "home page put back as found"))
        except Exception:  # noqa: BLE001 — whatever stops the put back, a person restores the layout
            ctx.manual(
                tr(
                    f"remettre l'accueil comme avant (Options › {home_custom.ROW_TITLE}) : ordre {self.order}, "
                    f"interrupteurs {self.states}, cartes {self.widgets}, page au démarrage {self.start}"
                    + (f", retirer « {OWN_NAME} »" if self.added else ""),
                    f"put the home page back (Options › {home_custom.ROW_TITLE}): order {self.order}, "
                    f"switches {self.states}, cards {self.widgets}, page at start {self.start}"
                    + (f", remove « {OWN_NAME} »" if self.added else ""),
                )
            )


def run(ctx) -> None:
    state = HomeCustomRun(ctx)
    try:
        steps = (state.read_page, state.toggle, state.reorder, state.own_shortcut, state.info_card, state.start_page)
        for name, step in zip(CHECKS, steps, strict=True):
            ctx.check(name, step)
    finally:
        state.put_back()
