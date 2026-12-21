"""Options › Personnaliser l'accueil: a shortcut shown or hidden, then moved, the home page following; all put back.

Each check opens the page from the home screen (Options, the search
« accueil », the row « Personnaliser l'accueil ») and may fail alone:

- ``page``: the page lists the eight shortcuts, each with its switch;
  their order and states are read and kept. Without the states (a
  uiautomator dump that gives the switches none, on a release build) the
  two checks after it are skipped, so the phone is never left on a layout
  the scenario cannot undo;
- ``nouvelle_basculee``: the switch of « Nouvelle » touched reads the
  other state; the home page then shows the cards of the switched-on
  shortcuts in the page's order (« Téléphone » with or without: the
  dialer role is not read); the switch touched back, the home page shows
  the starting cards again;
- ``ordre``: « Descendre » of the first shortcut swaps it with the
  second; the home page follows that order; « Monter » brings it back.

The switch and the order are put back in a ``finally``, or a
``À LA MAIN :`` line says what to restore. Writes: the stored home layout
(``home_layout``), left as found. No note, nothing sent to a server.
"""

from __future__ import annotations

from uia import app, home_custom
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr

NAME = "home_custom"
TITLE = (
    "Personnaliser l'accueil : raccourci affiché, ordre, remis",
    "Customise the home page: shortcut shown, order, put back",
)

CHECKS = ("page", "nouvelle_basculee", "ordre")
#: The shortcut the switch check touches: hidden by default, so a fresh phone shows it for the check's length only.
SHORTCUT = "new"


class HomeCustomRun:
    """One run: the order and the switches read on opening, and what the run changed."""

    def __init__(self, ctx):
        self.ctx = ctx
        self.order: list[str] | None = None
        self.states: dict[str, bool] | None = None
        self.switched = False
        self.moved: str | None = None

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

    def put_back(self) -> None:
        """Touches the switch back and moves the shortcut back when a check stopped midway; À LA MAIN on failure."""
        d, ctx = self.ctx.device, self.ctx
        if not self.switched and self.moved is None:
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
            ctx.log(tr("accueil remis comme trouvé", "home page put back as found"))
        except Exception:  # noqa: BLE001 — whatever stops the put back, a person restores the layout
            ctx.manual(
                tr(
                    f"remettre l'accueil comme avant (Options › {home_custom.ROW_TITLE}) : ordre {self.order}, "
                    f"interrupteurs {self.states}",
                    f"put the home page back (Options › {home_custom.ROW_TITLE}): order {self.order}, "
                    f"switches {self.states}",
                )
            )


def run(ctx) -> None:
    state = HomeCustomRun(ctx)
    try:
        for name, step in zip(CHECKS, (state.read_page, state.toggle, state.reorder), strict=True):
            ctx.check(name, step)
    finally:
        state.put_back()
