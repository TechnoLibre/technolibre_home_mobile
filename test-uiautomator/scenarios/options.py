"""The Options page grouped in sections: its search, its favourites and their order, its recents, developer mode.

Each check starts from the home screen (Options) and may fail alone:

- ``recherche_filtre``: « QR » (capitals) keeps the row « QR code » and
  hides « Langue »; « ecran » (no accent) finds « Mise en veille » by its
  keyword « écran allumé »; « zzuia » shows « Aucune option ne
  correspond à « zzuia » » and no row; the field emptied brings the page
  back;
- ``epingler_desepingler``: a route row that is not a favourite, taken
  from a list of candidates (« Traduction », « Processus »…): its star
  (« Épingler : … ») puts it in Favoris, touched again (« Retirer des
  favoris : … ») it leaves them; on a phone without favourites, Favoris
  says how to pin a row before and after;
- ``mode_de_tri``: the starting mode is read on the sort button
  (« Tri : … »), which shows with or without favourites; two candidates
  pinned, the button goes to « Alphabétique », the favourites then read
  in order by name, and « Réordonnable » starts from that order;
  « Ranger » lists them in that order with « Glissez une poignée… »,
  « Terminé » brings the shortcuts back; the button is brought back to
  the starting mode. Entering « Réordonnable » always rewrites the order
  by hand as the order by name (the owner's rule), so a phone found in
  « Réordonnable » is skipped, its order untouched; from another mode the
  order by hand stored earlier is replaced, an order the page can no
  longer show anyway. The drag itself is not checked (a gesture too
  fragile through ``input``);
- ``recents_deux_outils``: two route rows that are not favourites are
  opened one after the other, then Options again: Récents shows them, the
  last opened first;
- ``mode_developpeur``: read only, on the phone as found. Developer mode
  off: « Activer mode dev » shows and the row « Mode développeur » does
  not. On: no « Activer mode dev »; « Mode développeur » shows « Actif »
  and opens its page, which lists « Base de données » with its « Ouvrir »
  button and offers « Désactiver le mode développeur » (or says a
  development build keeps the mode on); the back key returns to Options.
  It never unlocks nor turns off the mode: the confirmation is a native
  dialog, and either change would alter the phone.

A check that pins a row unpins it, and one that moves the sort mode
moves it back (which also leaves the list to arrange), in a ``finally``. Writes: on the phone, two uses in the
Options recents (options.recents), which the interface cannot remove;
the favourites and their sort mode are left as found. No row's own
setting is touched: only stars, the sort button and the search field.
Developer mode is left as found.
"""

from __future__ import annotations

from uia import app, options
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr

NAME = "options"
TITLE = (
    "Page Options : recherche, favoris, récents et mode développeur",
    "Options page: search, favourites, recents and developer mode",
)

CHECKS = (
    "recherche_filtre",
    "epingler_desepingler",
    "mode_de_tri",
    "recents_deux_outils",
    "mode_developpeur",
)


class OptionsRun:
    """One run of the checks, with what they changed and must put back."""

    def __init__(self, ctx):
        self.ctx = ctx

    def search_filters(self) -> None:
        """Capitals, a word without accent and a query matching nothing, then the field emptied."""
        ctx, d = self.ctx, self.ctx.device
        options.open_page(d, app.reset_to_home(d))
        nodes = options.search(d, "QR")
        shown = options.shown_row_ids(nodes, (options.ROW_QR, options.ROW_LANGUAGE))
        if shown != [options.ROW_QR]:
            raise UiError(tr(f"« QR » montre {shown}", f"« QR » shows {shown}"))
        ctx.log(tr("« QR » : « QR code » gardé, « Langue » caché", "« QR »: « QR code » kept, « Langue » hidden"))
        nodes = options.search(d, "ecran")
        if options.ROW_KEEP_AWAKE not in options.shown_row_ids(nodes, (options.ROW_KEEP_AWAKE,)):
            raise UiError(
                tr("« ecran » ne trouve pas « Mise en veille »", "« ecran » does not find « Mise en veille »")
            )
        ctx.log(tr("« ecran » : « Mise en veille » trouvé", "« ecran »: « Mise en veille » found"))
        nodes = options.search(d, "zzuia")
        message = options.empty_message(nodes)
        if message is None or options.shown_row_ids(nodes, (options.ROW_QR, options.ROW_LANGUAGE)):
            raise UiError(tr("« zzuia » ne vide pas la page", "« zzuia » does not empty the page"))
        ctx.log(tr(f"« zzuia » : « {message} »", f"« zzuia »: « {message} »"))
        options.clear_search(d)

    def pin_unpin(self) -> None:
        """A candidate's star pins it, then unpins it; without favourites, the hint shows around."""
        ctx, d = self.ctx, self.ctx.device
        nodes = options.open_page(d, app.reset_to_home(d))
        [title] = options.unpinned_candidates(nodes, 1)
        empty = not options.favorites(nodes)
        if empty and not options.favorites_hint(nodes):
            raise UiError(tr("Favoris vide sans indication", "empty Favoris without its hint"))
        pinned = False
        try:
            nodes = options.toggle_star(d, title, pinned_after=True)
            pinned = True
            if options.favorites_hint(nodes):
                raise UiError(tr("indication encore là avec un favori", "hint still there with a favourite"))
            ctx.log(tr(f"« {title} » épinglé", f"« {title} » pinned"))
            nodes = options.toggle_star(d, title, pinned_after=False)
            pinned = False
            if empty and not options.favorites_hint(nodes):
                raise UiError(tr("indication absente, Favoris vidé", "hint missing once Favoris is empty"))
            ctx.log(tr(f"« {title} » désépinglé", f"« {title} » unpinned"))
        finally:
            if pinned:
                options.toggle_star(d, title, pinned_after=False)

    def sort_mode(self) -> None:
        """Two candidates pinned; by name, then by hand from that order, arranged and back; mode put back."""
        ctx, d = self.ctx, self.ctx.device
        nodes = options.open_page(d, app.reset_to_home(d))
        # The button shows with or without favourites: the mode is read before anything changes.
        start = options.sort_mode(nodes)
        if start is None:
            raise UiError(tr("bouton de tri absent", "sort button missing"))
        if start == "manual":
            raise ScenarioSkipped(
                tr(
                    "favoris « Réordonnable » : le cycle réécrirait leur ordre par nom",
                    "favourites « Réordonnable »: the cycle would rewrite their order by name",
                )
            )
        mine: list[str] = []
        try:
            for title in options.unpinned_candidates(nodes, 2):
                options.toggle_star(d, title, pinned_after=True)
                mine.append(title)
            for _ in range(options.sort_presses(start, "alpha")):
                options.cycle_sort(d)
            by_name = options.favorites(d.dump())
            if not options.alpha_sorted(by_name):
                raise UiError(tr(f"« Alphabétique » : {by_name}", f"« Alphabétique »: {by_name}"))
            ctx.log(tr(f"« Alphabétique » : {', '.join(by_name)}", f"« Alphabétique »: {', '.join(by_name)}"))
            nodes = options.cycle_sort(d)
            by_hand = options.favorites(nodes)
            if by_hand != by_name:
                raise UiError(tr(f"« Réordonnable » part de {by_hand}", f"« Réordonnable » starts from {by_hand}"))
            ctx.log(
                tr("« Réordonnable » part de l'ordre alphabétique", "« Réordonnable » starts from the order by name")
            )
            to_arrange = options.arranged(options.toggle_arrange(d, arranging_after=True))
            if to_arrange != by_name:
                raise UiError(tr(f"« Ranger » liste {to_arrange}", f"« Ranger » lists {to_arrange}"))
            shown = options.favorites(options.toggle_arrange(d, arranging_after=False))
            if shown != by_name:
                raise UiError(tr(f"« Terminé » montre {shown}", f"« Terminé » shows {shown}"))
            ctx.log(tr("« Ranger » puis « Terminé » : même ordre", "« Ranger » then « Terminé »: same order"))
        finally:
            # A press of the sort button also leaves the list to arrange.
            current = options.sort_mode(d.dump())
            if current is not None:
                for _ in range(options.sort_presses(current, start)):
                    options.cycle_sort(d)
            for title in mine:
                options.toggle_star(d, title, pinned_after=False)

    def recents_two_tools(self) -> None:
        """Two route rows opened in turn; Récents then shows them, the last first."""
        ctx, d = self.ctx, self.ctx.device
        nodes = options.open_page(d, app.reset_to_home(d))
        first, second = options.unpinned_candidates(nodes, 2)
        for title in (first, second):
            options.open_page(d, app.reset_to_home(d))
            options.open_row(d, title)
            ctx.log(tr(f"« {title} » ouvert", f"« {title} » opened"))
        nodes = options.open_page(d, app.reset_to_home(d))
        shown = options.recents(nodes)
        if shown[:2] != [second, first]:
            raise UiError(tr(f"Récents : {shown}", f"Recents: {shown}"))
        ctx.log(tr(f"Récents : {', '.join(shown)}", f"Recents: {', '.join(shown)}"))

    def developer_mode(self) -> None:
        """The developer mode row as found; when on, its page, its tools and the way back."""
        ctx, d = self.ctx, self.ctx.device
        nodes = options.open_page(d, app.reset_to_home(d))
        state = options.dev_mode_row(nodes)
        if state is None:
            raise UiError(
                tr(
                    "ni « Activer mode dev » seul ni « Mode développeur » seul",
                    "neither « Activer mode dev » alone nor « Mode développeur » alone",
                )
            )
        if state == "locked":
            if options.DEV_UNLOCK_LABEL not in options.row_texts(nodes, options.DEV_UNLOCK_ID):
                raise UiError(tr("« Activer mode dev » sans son libellé", "« Activer mode dev » without its label"))
            ctx.log(
                tr(
                    "mode développeur éteint : « Activer mode dev » présent, « Mode développeur » absent",
                    "developer mode off: « Activer mode dev » shown, « Mode développeur » absent",
                )
            )
            return
        texts = options.row_texts(nodes, options.DEVELOPER_ID)
        if options.DEV_MODE_ON not in texts:
            raise UiError(
                tr(f"« Mode développeur » sans « Actif » : {texts}", f"« Mode développeur » without « Actif »: {texts}")
            )
        ctx.log(tr("« Mode développeur » : « Actif »", "« Mode développeur »: « Actif »"))
        page = options.open_developer_page(d)
        tools = options.developer_tools(page)
        if options.DATABASE_TITLE not in tools:
            raise UiError(tr(f"outils listés : {tools}", f"tools listed: {tools}"))
        offer = options.turn_off_offer(page)
        if offer is None:
            raise UiError(
                tr("ni bouton de désactivation ni phrase du build", "neither turn-off button nor build sentence")
            )
        listed = ", ".join(tools)
        ctx.log(tr(f"outils : {listed} ; désactivation : {offer}", f"tools: {listed}; turn off: {offer}"))
        options.back_to_page(d)
        ctx.log(tr("retour aux Options", "back to Options"))


def run(ctx) -> None:
    state = OptionsRun(ctx)
    steps = (state.search_filters, state.pin_unpin, state.sort_mode, state.recents_two_tools, state.developer_mode)
    for name, step in zip(CHECKS, steps, strict=True):
        ctx.check(name, step)
