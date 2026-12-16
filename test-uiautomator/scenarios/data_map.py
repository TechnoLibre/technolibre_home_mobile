"""The « Où sont mes données ? » page: its guide, the live state per server, and a note's inspector.

Each check may fail alone; the note is made by the third and deleted by
the last:

- ``guide_complet``: Options › Synchronisation & Odoo › « Où sont mes
  données ? »; the page shows the eight action titles of the guide
  (« Synchroniser » … « Sans serveur »);
- ``etat_par_serveur``: the same page, once it has read the phone's
  tables (up to data_map.SETTLE seconds): either « Aucun serveur
  configuré… » and no server, or each server's host with its three rows
  (« Notes », « Tâches », « Traces GPS ») of three counts
  (« Synchronisées », « En attente », « En erreur ou bloquées »); then
  « Seulement sur ce téléphone » with its two counts (« Notes : »,
  « Traces GPS : »). A page that could not read its tables fails with
  its error line;
- ``inspecteur_note``: Notes › Nouvelle note ``UIA donnees <stamp>``;
  the note reopened, its options, then ℹ (« Où sont ses données ? »)
  show « Où est cette note ? » with « Seulement sur ce téléphone. » or a
  server's state line, and the → button « Liste des notes » but not
  « Ouvrir la note », since the inspector is opened on the note's own
  page; « Fermer » closes it;
- ``note_supprimee``: the note is deleted through the note list's edit
  mode (nfc.delete_own_note: the app may ask for the biometric sensor).
  Skipped when no note was made; a note it could not delete leaves a
  ``MANUAL:`` line naming it.

Writes: one note on the phone, deleted by the last check. Nothing is
synced: the page and the inspector only read the phone's tables.
"""

from __future__ import annotations

import time

from uia import app, data_map, nfc
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr

NAME = "data_map"
TITLE = ("Où sont mes données ?", "Where is my data?")
CHECKS = ("guide_complet", "etat_par_serveur", "inspecteur_note", "note_supprimee")


def check_state(found: dict, no_server_shown: bool) -> str:
    """Checks the counts of the page (data_map.counts); returns a line describing them, UiError otherwise.

    Each server needs its three rows of three counts and the phone-only
    group its two counts; with no server, the page must say so, and with
    one it must not.
    """
    local = found.get(data_map.LOCAL)
    if not isinstance(local, list) or len(local) != len(data_map.LOCAL_PREFIXES):
        raise UiError(tr(f"« {data_map.LOCAL} » : {local}", f"« {data_map.LOCAL} »: {local}"))
    servers = {name: rows for name, rows in found.items() if name != data_map.LOCAL}
    if not servers and not no_server_shown:
        raise UiError(tr("ni serveur ni « Aucun serveur configuré… »", "no server and no « Aucun serveur configuré… »"))
    if servers and no_server_shown:
        raise UiError(
            tr(
                f"« Aucun serveur configuré… » avec {', '.join(servers)}",
                f"« Aucun serveur configuré… » beside {', '.join(servers)}",
            )
        )
    parts = []
    for name, rows in servers.items():
        wanted = list(data_map.ROW_LABELS.values())
        if (
            not isinstance(rows, dict)
            or list(rows) != wanted
            or any(len(values) != len(data_map.COUNT_PREFIXES) for values in rows.values())
        ):
            raise UiError(tr(f"« {name} » : {rows}", f"« {name} »: {rows}"))
        parts.append(f"{name} {rows}")
    parts.append(f"{data_map.LOCAL} {local}")
    return "; ".join(parts)


class DataMapRun:
    """The note one run makes, its title unique to the second."""

    def __init__(self, ctx):
        self.ctx = ctx
        self.title = data_map.note_title(time.strftime("%Y%m%d-%H%M%S"))
        self.created = False

    def guide(self) -> None:
        """The page shows the guide's eight action titles."""
        ctx, d = self.ctx, self.ctx.device
        data_map.open_page(d)
        data_map.read_guide(d)
        ctx.log(tr(f"guide : {len(data_map.ACTION_TITLES)} actions", f"guide: {len(data_map.ACTION_TITLES)} actions"))

    def state(self) -> None:
        """Once read, the state shows nine counts per server, or « Aucun serveur configuré… », then two on the phone."""
        ctx, d = self.ctx, self.ctx.device
        data_map.open_page(d)
        nodes = data_map.read_state(d)
        shown = set(data_map.texts(data_map.page_nodes(nodes)))
        if data_map.LOAD_ERROR in shown:
            raise UiError(tr(f"« {data_map.LOAD_ERROR} »", f"« {data_map.LOAD_ERROR} »"))
        ctx.log(check_state(data_map.counts(nodes), no_server_shown=data_map.NO_SERVER in shown))

    def inspector(self) -> None:
        """A new note's ℹ says where it is and leads to the list, not to the note shown; « Fermer » closes it."""
        ctx, d = self.ctx, self.ctx.device
        app.open_notes_list(d, app.reset_to_home(d))
        self.created = True
        # The sync button create_note waits for is read by uiautomator: the DOM read names it by its icon.
        with d.uiautomator_only():
            app.create_note(d, self.title)
        lines = data_map.where_lines(data_map.open_note_inspector(d, self.title))
        if not data_map.where_shown(lines):
            raise UiError(tr(f"inspecteur : {lines}", f"inspector: {lines}"))
        if not data_map.go_shown(lines, data_map.GO_LIST) or data_map.go_shown(lines, data_map.GO_NOTE):
            raise UiError(
                tr(
                    f"boutons → : « {data_map.GO_LIST} » attendu, « {data_map.GO_NOTE} » masqué ; {lines}",
                    f"→ buttons: « {data_map.GO_LIST} » expected, « {data_map.GO_NOTE} » hidden; {lines}",
                )
            )
        ctx.log(tr(f"inspecteur : {' | '.join(lines)}", f"inspector: {' | '.join(lines)}"))
        data_map.close_dialog(d)
        ctx.log(tr(f"« {data_map.CLOSE} » le referme", f"« {data_map.CLOSE} » closes it"))

    def delete(self) -> None:
        """The note of this run deleted through the note list; MANUAL when it cannot be."""
        ctx = self.ctx
        if not self.created:
            raise ScenarioSkipped(tr("aucune note créée", "no note made"))
        try:
            nfc.delete_own_note(ctx, self.title)
        except Exception:
            ctx.manual(tr(f"supprimer la note « {self.title} »", f"delete the note « {self.title} »"))
            raise
        ctx.log(tr(f"note « {self.title} » supprimée", f"note « {self.title} » deleted"))


def run(ctx) -> None:
    state = DataMapRun(ctx)
    steps = (state.guide, state.state, state.inspector, state.delete)
    for name, step in zip(CHECKS, steps, strict=True):
        ctx.check(name, step)
