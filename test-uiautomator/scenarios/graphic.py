"""Options › Apparence: the eight themes and six fonts, the new ones chosen in turn, the user's choice put back.

Each check opens the section from the home screen and may fail alone:

- ``choix_listes``: the section lists the eight themes (« Clair »,
  « Coloré », « Sépia », « Clair contraste élevé », « Anthracite »,
  « Nuit », « Bleu nuit », « Noir OLED ») and the six fonts, each reading
  font with the readers it serves (« Atkinson Hyperlegible » « Basse
  vision », « OpenDyslexic » « Dyslexie », « Lexend » « Fluidité de
  lecture »); the theme and the font checked are read and kept;
- ``themes_nouveaux``: « Sépia », « Clair contraste élevé », « Noir OLED »
  and « Bleu nuit » touched in turn each read checked, the screen saved
  as a PNG under out/ for each;
- ``polices_nouvelles``: the three reading fonts the same way;
- ``choix_remis``: the theme and the font read at the start read checked
  again.

Every switching check puts back the theme and the font read by
``choix_listes`` in a ``finally``; without them (a release build whose
WebView exposes no checked state) the switching checks are skipped, so the
phone is never left on a choice the scenario cannot undo. Writes: the
``color_theme`` and ``font_family`` preferences, left as found.
"""

from __future__ import annotations

import time

from uia import graphic
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr

NAME = "graphic"
TITLE = (
    "Apparence : thèmes et polices, choix remis",
    "Appearance: themes and fonts, choice put back",
)

CHECKS = ("choix_listes", "themes_nouveaux", "polices_nouvelles", "choix_remis")


def stamp() -> str:
    return time.strftime("%Y%m%d-%H%M%S")


class GraphicRun:
    """One run of the checks, with the theme and font found, which every switch puts back."""

    def __init__(self, ctx):
        self.ctx = ctx
        self.theme: str | None = None
        self.font: str | None = None

    def lists_choices(self) -> None:
        """Every theme and font is offered; the ones checked are kept to put back."""
        ctx, d = self.ctx, self.ctx.device
        nodes = graphic.open_section(d)
        missing = graphic.missing_choices(nodes, graphic.theme_choices()) + graphic.missing_choices(
            nodes, graphic.font_choices()
        )
        if missing:
            raise UiError(tr(f"choix absents : {missing}", f"choices missing: {missing}"))
        self.theme, self.font = graphic.read_theme(d, nodes), graphic.read_font(d, nodes)
        ctx.log(tr(f"thème {self.theme}, police {self.font}", f"theme {self.theme}, font {self.font}"))
        if self.theme is None or self.font is None:
            raise UiError(
                tr(
                    "choix coché illisible (ni l'accessibilité ni le DOM d'un APK de débogage ne le donnent)",
                    "checked choice unreadable (neither accessibility nor a debug APK's DOM gives it)",
                )
            )

    def _needs_found(self) -> None:
        if self.theme is None or self.font is None:
            raise ScenarioSkipped(
                tr(
                    "thème ou police de départ inconnus : rien n'est changé",
                    "starting theme or font unknown: nothing is changed",
                )
            )

    def _put_back(self) -> None:
        """Checks the theme and the font found again, whatever the check left."""
        d = self.ctx.device
        nodes = graphic.open_section(d)
        if graphic.read_theme(d, nodes) != self.theme:
            nodes = graphic.choose_theme(d, self.theme)
        if graphic.read_font(d, nodes) != self.font:
            graphic.choose_font(d, self.font)

    def _shot(self, what: str) -> None:
        d = self.ctx.device
        path = d.screenshot(d.out_dir / f"{stamp()}_{NAME}_{what}.png")
        self.ctx.log(tr(f"capture : {path}", f"capture: {path}"))

    def new_themes(self) -> None:
        """Each new theme touched reads checked; its screen is saved."""
        self._needs_found()
        d = self.ctx.device
        try:
            graphic.open_section(d)
            for key in graphic.NEW_THEMES:
                graphic.choose_theme(d, key)
                self.ctx.log(f"✓ {graphic.THEMES[key][1]}")
                self._shot(f"theme_{key}")
        finally:
            self._put_back()

    def new_fonts(self) -> None:
        """Each reading font touched reads checked; its screen is saved."""
        self._needs_found()
        d = self.ctx.device
        try:
            graphic.open_section(d)
            for key in graphic.NEW_FONTS:
                graphic.choose_font(d, key)
                self.ctx.log(f"✓ {graphic.FONTS[key]}")
                self._shot(f"police_{key}")
        finally:
            self._put_back()

    def choice_put_back(self) -> None:
        """The theme and the font found at the start read checked."""
        self._needs_found()
        d = self.ctx.device
        nodes = graphic.open_section(d)
        now = (graphic.read_theme(d, nodes), graphic.read_font(d, nodes))
        if now != (self.theme, self.font):
            raise UiError(
                tr(
                    f"choix {now} au lieu de {(self.theme, self.font)}",
                    f"choice {now} instead of {(self.theme, self.font)}",
                )
            )


def run(ctx) -> None:
    r = GraphicRun(ctx)
    steps = (r.lists_choices, r.new_themes, r.new_fonts, r.choice_put_back)
    for name, step in zip(CHECKS, steps):
        ctx.check(name, step)
