"""The ⭐ checks of the sync device checklist that a phone alone can prove.

The checklist (sync validation before merging the sync branch) marks eight
checks as essential. Those below run without a second server, a second
company or an edit made on the server; each starts from the home screen
and creates its own note, so any of them can fail alone.

Automated, on the phone:

- ⭐1 the app starts past "Vérification migrations…" to its home screen
  (the app is stopped then started; its data stays);
- ⭐1 the history lists the sync migrations 2026102201 → 2026102302 once
  each (shared with the migration_history scenario);
- ⭐3, app side: a note already linked to a task, retitled then pushed with
  a short tap, keeps the same "Lié à #N" (no new link is made);
- ⭐4, app side: a new note's first sync as a task offers "Projet de la
  nouvelle tâche", takes UIA_SYNC_PROJECT when set, and ends linked;
- ⭐6, app side: in airplane mode the task waits ("Modifications en
  attente", panel "En attente d'envoi."); airplane mode off, the note syncs
  without a tap and holds a single link. Skipped over adb tcp (airplane
  mode would cut adb) and when the phone keeps a network in airplane mode.

Left to a person, printed as ``MANUAL: …`` on every run:

- ⭐2: notes, tags and applications unchanged after ``adb install -r`` of
  this APK over the one of the main branch, the media of a note still
  open, an application still logs in without its password — the test never
  installs an APK;
- ⭐1: the note_links counts of entry 2026102201 match the notes synced
  before the update;
- ⭐3, server side: task #N renamed in Odoo, no second task;
- ⭐4, server side: the task sits in the chosen project;
- ⭐5: one task per note and per server, on two servers;
- ⭐6, server side: the task created once only;
- ⭐7: a conflict on one field, which needs an edit on the server;
- ⭐8: photo, audio and video attached once to the task, which needs the
  camera, the microphone and the server's view.

Writes: notes on the phone and tasks on UIA_SYNC_SERVER, all kept.
"""

from __future__ import annotations

import time

from uia import app
from uia.errors import ScenarioSkipped, UiError, UiTimeout

from .create_and_sync import unique_title
from .migration_history import check_sync_migrations

NAME = "sync_stars"
TITLE = "Étoiles de la checklist de synchro / Sync checklist stars"

MANUAL = (
    "⭐2 après « adb install -r » depuis l'APK de main : mêmes nombres de notes, étiquettes, "
    "applications ; médias d'une note témoin lisibles ; connexion d'une application sans retaper "
    "le mot de passe / same counts, media and stored credentials after the upgrade",
    "⭐1 entrée 2026102201 : comptes « note_links : N/N migrée(s) » cohérents avec les notes "
    "synchronisées avant la mise à jour / counts match the notes synced before",
    "⭐3 côté Odoo : la tâche #N porte le nouveau titre, aucune seconde tâche / renamed, no duplicate",
    "⭐4 côté Odoo : la tâche est dans le projet choisi / task in the chosen project",
    "⭐5 deux serveurs : une tâche par serveur, sans échange d'ids / one task per server",
    "⭐6 côté Odoo : la tâche créée hors ligne n'existe qu'une fois / created once only",
    "⭐7 conflit : même titre modifié dans l'app et dans Odoo, choix champ par champ / conflict dialog",
    "⭐8 photo, audio et vidéo joints une seule fois à la tâche / attachments sent once",
)


def _server(ctx) -> str:
    return ctx.require_config("UIA_SYNC_SERVER", "serveur à choisir dans le panneau / server to pick")


def _linked(ctx, server: str) -> list[int]:
    """The "Lié à #N" ids of server in the open note's panel (opened, then cancelled)."""
    d = ctx.device
    app.open_panel(d)
    try:
        return app.linked_ids(app.find_server(app.panel_servers(app.wait_panel_loaded(d)), server))
    finally:
        app.cancel_panel(d)


def check_boot(ctx) -> None:
    """⭐1: a cold start reaches the home screen, with no "Erreur : …" boot line."""
    d = ctx.device
    d.force_stop()
    time.sleep(1)
    started = time.monotonic()
    app.reset_to_home(d, timeout=60)
    ctx.log(f"accueil atteint en / home reached in {time.monotonic() - started:.1f}s")


def check_resync_keeps_link(ctx) -> None:
    """⭐3 app side: retitle a linked note, push it, the link id does not change."""
    server = _server(ctx)
    d = ctx.device
    title = unique_title("uia-s3")
    status, label = app.create_and_sync_task(d, server, title, ctx.config.get("UIA_SYNC_PROJECT", ""))
    if status != "synced":
        raise UiError(f"première synchro / first sync: {label!r}")
    before = _linked(ctx, server)
    if len(before) != 1:
        raise UiError(f"un lien attendu / one link expected: {before}")
    new_title = app.append_to_title(d, "x2")
    status, label = app.wait_sync_status(d, {"pending"}, timeout=15)
    ctx.log(f"après modification / after edit: {label}")
    button = app.sync_button(d)
    if button is None:
        raise UiError("bouton de synchro introuvable / sync button not found")
    d.tap(button)  # a short tap pushes: the note's task is already chosen
    status, label = app.wait_sync_settled(d)
    if status != "synced":
        raise UiError(f"resynchro / resync: {label!r}")
    after = _linked(ctx, server)
    if after != before:
        raise UiError(f"lien changé / link changed: {before} → {after}")
    ctx.log(f"« {new_title} » toujours liée à / still linked to #{after[0]}")


def check_first_sync_project(ctx) -> None:
    """⭐4 app side: the Task row offers a project; the first sync ends linked."""
    server = _server(ctx)
    project = ctx.config.get("UIA_SYNC_PROJECT", "")
    d = ctx.device
    title = unique_title("uia-s4")
    app.reset_to_home(d)
    app.open_notes_list(d)
    app.create_note(d, title)
    app.open_panel(d)
    app.select_only_server(d, server)
    row = app.tick_only_task(d, server)
    if row.project_select is None or app.PANEL_TASK_PROJECT not in row.texts:
        raise UiError("« Projet de la nouvelle tâche » absent / project choice not offered")
    if project:
        app.choose_project(d, row, project)
        row = app.find_server(app.panel_servers(app.wait_panel_loaded(d)), server)
        if row.project_select is None or row.project_select.text != project:
            shown = row.project_select.text if row.project_select else None
            raise UiError(f"projet affiché / project shown: {shown!r}, attendu / expected {project!r}")
    else:
        ctx.log(f"UIA_SYNC_PROJECT vide : projet par défaut / default project « {row.project_select.text} »")
    app.confirm_panel(d)
    status, label = app.wait_sync_settled(d)
    if status != "synced" or server.rstrip("/") not in label:
        raise UiError(f"statut / status: {label!r}")
    ids = _linked(ctx, server)
    if len(ids) != 1:
        raise UiError(f"un lien attendu / one link expected: {ids}")
    ctx.log(f"« {title} » → tâche / task #{ids[0]}")


def _wait_network(d, offline: bool, timeout: float = 30) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if (d.default_network() == "none") == offline:
            return True
        time.sleep(1)
    return False


def check_offline_once(ctx) -> None:
    """⭐6 app side: queued in airplane mode, sent without a tap when the network returns."""
    server = _server(ctx)
    d = ctx.device
    if d.is_tcp:
        raise ScenarioSkipped("adb par le réseau : le mode avion couperait adb / adb over tcp")
    if d.airplane_mode():
        raise ScenarioSkipped("mode avion déjà actif / airplane mode already on")
    title = unique_title("uia-s6")
    app.reset_to_home(d)
    app.open_notes_list(d)
    app.create_note(d, title)
    try:
        d.set_airplane_mode(True)
        if not _wait_network(d, offline=True):
            raise ScenarioSkipped("un réseau reste actif en mode avion (Wi-Fi gardé ?) / a network stays up")
        time.sleep(2)  # the app hears the change through its network listener
        app.open_panel(d)
        app.select_only_server(d, server)
        row = app.tick_only_task(d, server)
        if row.project_select is not None and row.project_select.text == app.PANEL_LATER:
            # "Choose later" would leave the creation waiting for an online tap
            app.choose_project(d, row, app.PANEL_NO_PROJECT)
        app.confirm_panel(d)
        status, label = app.wait_sync_settled(d, timeout=30)
        ctx.log(f"hors ligne / offline: {label}")
        if status != "pending":
            raise UiError(f"attendu « Modifications en attente », lu / read {label!r}")
        app.open_panel(d)
        try:
            queued = app.PANEL_QUEUED in app.find_server(app.panel_servers(app.wait_panel_loaded(d)), server).texts
        finally:
            app.cancel_panel(d)
        if not queued:
            raise UiError(f"« {app.PANEL_QUEUED} » absent du panneau / not shown in panel")
    finally:
        d.set_airplane_mode(False)
    if not _wait_network(d, offline=False, timeout=60):
        raise UiTimeout("le réseau ne revient pas / network did not come back")
    status, label = app.wait_sync_status(d, {"synced", "error", "conflict"}, timeout=120)
    ctx.log(f"réseau revenu / back online: {label}")
    if status != "synced":
        raise UiError(f"après retour du réseau / after reconnect: {label!r}")
    ids = _linked(ctx, server)
    if len(ids) != 1:
        raise UiError(f"un seul lien attendu / one link expected: {ids}")
    ctx.log(f"« {title} » → tâche / task #{ids[0]}")


def run(ctx) -> None:
    ctx.check("etoile1_demarrage", lambda: check_boot(ctx))
    ctx.check("etoile1_migrations", lambda: check_sync_migrations(ctx))
    ctx.check("etoile3_resynchro_garde_le_lien", lambda: check_resync_keeps_link(ctx))
    ctx.check("etoile4_premiere_synchro_projet", lambda: check_first_sync_project(ctx))
    ctx.check("etoile6_hors_ligne_une_seule_fois", lambda: check_offline_once(ctx))
    for item in MANUAL:
        ctx.manual(item)
