"""« Empêcher la mise en veille »: the box, the stored choice and the window flag agree.

Each check starts from the home screen (Options, the search « ecran »,
the row « Mise en veille » opened):

- ``six_touchers``: the box and KEEP_SCREEN_ON on the app's window
  (``dumpsys window windows``) agree on opening; then the box is touched
  TAPS times, and after each touch both read the other state within
  AGREE seconds;
- ``revisite``: back home, the row opened again shows the box in the
  state the last touch left, and the window flag agrees. The box then
  reads the stored choice, which the plugin's answer wrote: an app whose
  plugin answers the state from before the call fails here.

The box's state is read from the DOM (a debug build with the DOM read
on): a uiautomator dump gives none, and both checks are then skipped.
TAPS is even, so the run ends in the starting state; a failure in the
middle touches the box back to it, or leaves a ``À LA MAIN :`` line.
Writes: the stored « Empêcher la mise en veille » choice, put back. No
note, no other setting, nothing sent to a server.
"""

from __future__ import annotations

from uia import keep_awake
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr

NAME = "keep_awake"
TITLE = ("« Empêcher la mise en veille » : case et drapeau d'écran", "« Prevent sleep »: box and screen flag")

CHECKS = ("six_touchers", "revisite")
#: Touches of the box in six_touchers: even, so the box ends as found.
TAPS = 6

UNREADABLE = (
    "état de la case illisible : lecture DOM requise (APK de débogage, UIA_FAST_DUMP actif)",
    "box state unreadable: needs the DOM read (debug APK, UIA_FAST_DUMP on)",
)


class KeepAwakeRun:
    """One run: the state found on opening, and the state the box was left in."""

    def __init__(self, ctx):
        self.ctx = ctx
        self.start: bool | None = None
        self.current: bool | None = None
        self.tapped = False

    def open_row(self) -> list:
        """The row open; ScenarioSkipped when the dump gives the box no state."""
        nodes = keep_awake.open_row(self.ctx.device)
        if keep_awake.box_checked(nodes) is None:
            raise ScenarioSkipped(tr(*UNREADABLE))
        return nodes

    def six_taps(self) -> None:
        """Box and flag agree on opening, then after each of TAPS touches, on the other state each time."""
        ctx, d = self.ctx, self.ctx.device
        nodes = self.open_row()
        self.start = self.current = keep_awake.wait_agree(d)
        ctx.log(tr(f"à l'ouverture : case et drapeau à {self.start}", f"on opening: box and flag at {self.start}"))
        for i in range(1, TAPS + 1):
            keep_awake.tap_box(d, nodes)
            want = not self.current
            self.current = keep_awake.wait_agree(d, expected=want)
            ctx.log(tr(f"toucher {i} : case et drapeau à {want}", f"touch {i}: box and flag at {want}"))
            nodes = d.dump()
        self.tapped = True

    def revisit(self) -> None:
        """Home, then the row again: the box shows the last state set, and the flag agrees."""
        ctx, d = self.ctx, self.ctx.device
        if not self.tapped:
            raise ScenarioSkipped(tr("six_touchers n'a pas abouti", "six_touchers did not complete"))
        self.open_row()
        try:
            keep_awake.wait_agree(d, expected=self.current)
        except UiError as exc:
            raise UiError(tr(f"en revenant : {exc}", f"on returning: {exc}")) from exc
        ctx.log(tr(f"en revenant : case et drapeau à {self.current}", f"on returning: box and flag at {self.current}"))

    def put_back(self) -> None:
        """Touches the box back to the starting state when the run left it elsewhere; À LA MAIN on failure."""
        ctx, d = self.ctx, self.ctx.device
        if self.start is None:
            return
        try:
            nodes = keep_awake.open_row(d)
            if keep_awake.box_checked(nodes) != self.start:
                keep_awake.tap_box(d, nodes)
                keep_awake.wait_agree(d, expected=self.start)
                ctx.log(tr(f"case remise à {self.start}", f"box put back to {self.start}"))
        except Exception:  # noqa: BLE001 — whatever stops the touch back, a person puts the box back
            ctx.manual(
                tr(
                    f"remettre « Empêcher la mise en veille » à {self.start} (Options › Mise en veille)",
                    f"put « Empêcher la mise en veille » back to {self.start} (Options › Mise en veille)",
                )
            )


def run(ctx) -> None:
    state = KeepAwakeRun(ctx)
    try:
        for name, step in zip(CHECKS, (state.six_taps, state.revisit), strict=True):
            ctx.check(name, step)
    finally:
        state.put_back()
