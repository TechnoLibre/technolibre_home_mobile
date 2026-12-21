"""Options › Apparence: themes, accents and fonts, the new ones chosen in turn, the user's choice put back.

Each check opens the section from the home screen and may fail alone:

- ``choix_listes``: the section lists the eight themes (« Clair »,
  « Coloré », « Sépia », « Clair contraste élevé », « Anthracite »,
  « Nuit », « Bleu nuit », « Noir OLED ») and the six fonts, each reading
  font with the readers it serves (« Atkinson Hyperlegible » « Basse
  vision », « OpenDyslexic » « Dyslexie », « Lexend » « Fluidité de
  lecture »), and the seven accents (« Celle du thème », « Vert »,
  « Bleu », « Violet », « Rose », « Orange », « Turquoise ») show without
  a touch; the theme, the font and the accent checked are read and kept,
  and the custom colour, when « Personnalisée » is offered, read in the
  wheel's hex field, then « Annuler »;
- ``themes_nouveaux``: « Sépia », « Clair contraste élevé », « Noir OLED »
  and « Bleu nuit » touched in turn each read checked, the screen saved
  as a PNG under out/ for each;
- ``polices_nouvelles``: the three reading fonts the same way;
- ``accent_garde``: a hue touched reads checked, a PNG saved; a theme of
  the other family, then the starting theme, each chosen, read that hue
  checked, a PNG saved for each: switching theme keeps the accent;
- ``accent_perso``: « Choisir une couleur personnalisée » opens the wheel;
  an invented colour typed in its hex field and « Appliquer » touched,
  « Personnalisée » reads checked, a PNG saved;
- ``choix_remis``: the theme, the font and the accent read at the start
  read checked again.

Every switching check puts back the theme, the custom colour, the accent
and the font read by ``choix_listes`` in a ``finally``; without them (a
release build whose WebView exposes no checked state) the switching checks
are skipped, so the phone is never left on a choice the scenario cannot
undo. Writes: the ``color_theme``, ``font_family``, ``accent_color`` and
``accent_custom`` preferences, left as found; but for a phone that had no
custom colour: the app offers no way to forget one, so the invented colour
stays offered under « Personnalisée », not chosen, and the log says so.
"""

from __future__ import annotations

import time

from uia import graphic
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr

NAME = "graphic"
TITLE = (
    "Apparence : thèmes, accents et polices, choix remis",
    "Appearance: themes, accents and fonts, choice put back",
)

CHECKS = ("choix_listes", "themes_nouveaux", "polices_nouvelles", "accent_garde", "accent_perso", "choix_remis")


def stamp() -> str:
    return time.strftime("%Y%m%d-%H%M%S")


class GraphicRun:
    """One run of the checks, with the theme, font, accent and custom colour found, which every switch puts back."""

    def __init__(self, ctx):
        self.ctx = ctx
        self.theme: str | None = None
        self.font: str | None = None
        self.accent: str | None = None
        #: The custom colour found, six hex digits; None when « Personnalisée » was not offered.
        self.custom: str | None = None
        #: accent_perso applied a colour of its own: the one found is to be applied again.
        self.custom_changed = False

    def lists_choices(self) -> None:
        """Every theme, accent and font is offered; the ones checked are kept to put back."""
        ctx, d = self.ctx, self.ctx.device
        nodes = graphic.open_section(d)
        missing = [
            key
            for choices in (graphic.theme_choices(), graphic.font_choices(), graphic.accent_choices(graphic.PRESETS))
            for key in graphic.missing_choices(nodes, choices)
        ]
        if missing:
            raise UiError(tr(f"choix absents : {missing}", f"choices missing: {missing}"))
        self.theme, self.font = graphic.read_theme(d, nodes), graphic.read_font(d, nodes)
        self.accent = graphic.read_accent(d, nodes)
        self.custom = graphic.read_custom(d, nodes)
        ctx.log(
            tr(
                f"thème {self.theme}, police {self.font}, accent {self.accent}, couleur perso {self.custom}",
                f"theme {self.theme}, font {self.font}, accent {self.accent}, custom colour {self.custom}",
            )
        )
        if None in (self.theme, self.font, self.accent):
            raise UiError(
                tr(
                    "choix coché illisible (ni l'accessibilité ni le DOM d'un APK de débogage ne le donnent)",
                    "checked choice unreadable (neither accessibility nor a debug APK's DOM gives it)",
                )
            )

    def _needs_found(self) -> None:
        if None in (self.theme, self.font, self.accent):
            raise ScenarioSkipped(
                tr(
                    "thème, police ou accent de départ inconnus : rien n'est changé",
                    "starting theme, font or accent unknown: nothing is changed",
                )
            )

    def _put_back(self) -> None:
        """Checks the theme, the custom colour, the accent and the font found again, whatever the check left."""
        d = self.ctx.device
        nodes = graphic.open_section(d)
        if graphic.read_theme(d, nodes) != self.theme:
            nodes = graphic.choose_theme(d, self.theme)
        if self.custom_changed and self.custom:
            nodes = graphic.apply_custom(d, self.custom)
            self.custom_changed = False
        if graphic.read_accent(d, nodes) != self.accent:
            nodes = graphic.choose_accent(d, self.accent)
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

    def accent_kept(self) -> None:
        """A hue chosen folds the row on it; a theme of the other family, then the starting one, read it checked."""
        self._needs_found()
        d, log = self.ctx.device, self.ctx.log
        other = graphic.other_family(self.theme)
        hue = graphic.accent_to_try(self.accent)
        try:
            graphic.open_section(d)
            graphic.choose_accent(d, hue)
            log(f"✓ {graphic.ACCENTS[hue]}")
            self._shot(f"accent_{hue}")
            for theme in (other, self.theme):
                read = graphic.read_accent(d, graphic.choose_theme(d, theme))
                if read != hue:
                    raise UiError(
                        tr(
                            f"{theme} lit l'accent {read} au lieu de {hue}",
                            f"{theme} reads accent {read} instead of {hue}",
                        )
                    )
                log(f"✓ {graphic.THEMES[theme][1]} : {graphic.ACCENTS[hue]}")
                self._shot(f"accent_{hue}_{theme}")
        finally:
            self._put_back()

    def custom_applied(self) -> None:
        """An invented colour typed in the wheel's hex field and applied: « Personnalisée » reads checked."""
        self._needs_found()
        d, log = self.ctx.device, self.ctx.log
        colour = graphic.custom_to_try(self.custom)
        try:
            graphic.open_section(d)
            self.custom_changed = True
            graphic.apply_custom(d, colour)
            log(f"✓ « {graphic.WHEEL_OPEN} » : #{colour}, « {graphic.ACCENTS['custom']} »")
            self._shot("accent_custom")
        finally:
            self._put_back()
            if self.custom is None:
                log(
                    tr(
                        f"#{colour} reste offerte sous « {graphic.ACCENTS['custom']} », non choisie",
                        f"#{colour} stays offered under « {graphic.ACCENTS['custom']} », not chosen",
                    )
                )

    def choice_put_back(self) -> None:
        """The theme, the font and the accent found at the start read checked."""
        self._needs_found()
        d = self.ctx.device
        nodes = graphic.open_section(d)
        start = (self.theme, self.font, self.accent)
        now = (graphic.read_theme(d, nodes), graphic.read_font(d, nodes), graphic.read_accent(d, nodes))
        if now != start:
            raise UiError(tr(f"choix {now} au lieu de {start}", f"choice {now} instead of {start}"))


def run(ctx) -> None:
    r = GraphicRun(ctx)
    steps = (r.lists_choices, r.new_themes, r.new_fonts, r.accent_kept, r.custom_applied, r.choice_put_back)
    for name, step in zip(CHECKS, steps):
        ctx.check(name, step)
