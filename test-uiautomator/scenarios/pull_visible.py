"""A change made in Odoo, brought back to the open note: the banner says what changed; the list adds no badge.

Checks, the second skipped when the first did not reach the pull:

- ``bandeau_apres_pull``: a note ``uia-pv-YYYYmmdd-HHMMSS`` is made and
  sent as a task to UIA_SYNC_SERVER (app.create_and_sync_task, as
  create_and_sync), its task id read as « Lié à #N » in the sync panel.
  The PC logs into that server with UIA_SELF_LOGIN on UIA_CHAT_DB and
  writes the task's description ``<p>UIA ajouté depuis Odoo</p>``. In the
  open note, ⋯ › « Ramener depuis Odoo » must end on « Note mise à jour
  depuis … »; the sheet closed, the note shows the banner « Mis à jour
  depuis Odoo : … » with « Voir », « Annuler » and its ✕ « Fermer » (the
  banner lasts 10 s: it is read before);
- ``liste_sans_pastille``: back to the note list, the note is listed and
  carries no « Mis à jour » badge: it was open when the pull changed it.

Keys: UIA_SYNC_SERVER (the app must already hold an application for it,
as create_and_sync; UIA_SYNC_PROJECT is honoured the same way), and the
PC's login UIA_CHAT_DB, UIA_SELF_LOGIN, UIA_SELF_PASSWORD — the account
the phone uses on that server, so the task is its own. UIA_ALLOW_HTTP
lets the PC reach an ``http://`` server. Without them the scenario is
skipped before touching the phone.

Writes: one note on the phone and one task on the server, both kept; the
task's description is replaced once by the PC. Neither « Voir »,
« Annuler » nor ✕ is tapped, and nothing is deleted.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from scenarios.create_and_sync import unique_title
from uia import app
from uia import pull_visible as pv
from uia.config import _flag
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr
from uia.odoo import OdooClient

NAME = "pull_visible"
TITLE = ("Changements ramenés d'Odoo visibles", "Changes brought back from Odoo show")
CHECKS = ("bandeau_apres_pull", "liste_sans_pastille")
#: The keys the scenario cannot do without, in the order they are reported.
REQUIRED = ("UIA_SYNC_SERVER", "UIA_CHAT_DB", "UIA_SELF_LOGIN", "UIA_SELF_PASSWORD")
#: What the PC writes in the task: one paragraph the note does not hold.
DESCRIPTION = "<p>UIA ajouté depuis Odoo</p>"


@dataclass(frozen=True)
class Settings:
    """The server the note is sent to and the PC's login on it; the password kept out of repr()."""

    server: str
    db: str
    login: str
    password: str = field(repr=False)
    allow_http: bool


def settings(config: dict[str, str]) -> Settings:
    """The scenario's keys of a load_config() result; ScenarioSkipped naming the REQUIRED keys left empty."""
    missing = [key for key in REQUIRED if not config.get(key, "").strip()]
    if missing:
        where = config.get("_path") or "private/mobile/uiautomator.env"
        keys = ", ".join(missing)
        raise ScenarioSkipped(
            tr(f"{keys} non défini(s) ({where} ou environnement)", f"{keys} not set ({where} or environment)")
        )
    return Settings(
        server=config["UIA_SYNC_SERVER"].strip(),
        db=config["UIA_CHAT_DB"].strip(),
        login=config["UIA_SELF_LOGIN"].strip(),
        password=config["UIA_SELF_PASSWORD"],
        allow_http=_flag(config.get("UIA_ALLOW_HTTP")),
    )


def client(cfg: Settings) -> OdooClient:
    """An OdooClient on the scenario's server, not logged in; ScenarioSkipped for a URL it refuses (http)."""
    try:
        return OdooClient(cfg.server, cfg.db, allow_http=cfg.allow_http)
    except ValueError as exc:
        raise ScenarioSkipped(str(exc)) from None


def write_paragraph(cfg: Settings, task_id: int) -> None:
    """Logs into the server as the phone's account and replaces the task's description with DESCRIPTION."""
    odoo = client(cfg)
    odoo.login(cfg.login, cfg.password)
    odoo.call_kw("project.task", "write", [[task_id], {"description": DESCRIPTION}])


class PullRun:
    """The note one run makes and whether its pull was taken."""

    def __init__(self, ctx):
        self.ctx = ctx
        self.title = unique_title("uia-pv")
        self.pulled = False

    def make_task(self, server: str) -> int:
        """The note sent as a task to server; returns the task id the panel reads as « Lié à #N ».

        The project is UIA_SYNC_PROJECT when set, as create_and_sync chooses it.
        """
        ctx, d = self.ctx, self.ctx.device
        project = ctx.config.get("UIA_SYNC_PROJECT", "")
        status, label = app.create_and_sync_task(d, server, self.title, project)
        ctx.log(tr(f"note « {self.title} » : {label}", f"note « {self.title} »: {label}"))
        if status != "synced":
            raise UiError(tr(f"la note n'est pas synchronisée : {label!r}", f"note not synced: {label!r}"))
        app.open_panel(d)
        try:
            ids = app.linked_ids(app.find_server(app.panel_servers(app.wait_panel_loaded(d)), server))
        finally:
            app.cancel_panel(d)
        if len(ids) != 1:
            raise UiError(tr(f"attendu un seul « Lié à #N », lu : {ids}", f"expected one « Lié à #N », read: {ids}"))
        return ids[0]

    def banner(self) -> None:
        """Task made, paragraph written by the PC, pull from the open note, banner read with its buttons and its ✕."""
        ctx, d = self.ctx, self.ctx.device
        cfg = settings(ctx.config)
        client(cfg)
        task_id = self.make_task(cfg.server)
        write_paragraph(cfg, task_id)
        ctx.log(
            tr(f"tâche #{task_id} : un paragraphe écrit par le PC", f"task #{task_id}: one paragraph written by the PC")
        )
        result = pv.pull_open_note(d)
        ctx.log(tr(f"pull : {result}", f"pull: {result}"))
        if not pv.PULLED_RE.match(result):
            pv.close_sync_sheet(d)
            raise UiError(tr(f"le pull n'a rien ramené : {result!r}", f"the pull brought nothing back: {result!r}"))
        self.pulled = True
        pv.close_sync_sheet(d)
        nodes = pv.wait_banner(d)
        ctx.log(tr(f"bandeau : {pv.banner_text(nodes)}", f"banner: {pv.banner_text(nodes)}"))
        if not pv.banner_closable(nodes):
            raise UiError(tr("le bandeau n'a pas de ✕ « Fermer »", "the banner has no ✕ « Fermer »"))

    def list_badge(self) -> None:
        """Back to the note list: the note is listed without the « Mis à jour » badge."""
        ctx, d = self.ctx, self.ctx.device
        if not self.pulled:
            raise ScenarioSkipped(tr("aucun pull ramené", "no pull brought back"))
        nodes = app.open_notes_list(d, app.reset_to_home(d))
        pv.require_unbadged(nodes, self.title)
        ctx.log(tr(f"« {self.title} » listée sans pastille", f"« {self.title} » listed without a badge"))


def run(ctx) -> None:
    state = PullRun(ctx)
    for name, step in zip(CHECKS, (state.banner, state.list_badge), strict=True):
        ctx.check(name, step)
