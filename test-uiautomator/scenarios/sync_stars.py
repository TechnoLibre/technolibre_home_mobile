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
from uia.lang import tr

from .create_and_sync import unique_title
from .migration_history import check_sync_migrations

NAME = "sync_stars"
TITLE = ("Étoiles de la checklist de synchro", "Sync checklist stars")

# Each item is a (French, English) pair.
MANUAL = (
    (
        "⭐2 après « adb install -r » depuis l'APK de main : mêmes nombres de notes, étiquettes, "
        "applications ; médias d'une note témoin lisibles ; connexion d'une application sans retaper "
        "le mot de passe",
        "⭐2 after « adb install -r » from the APK of main: same counts of notes, tags, applications; "
        "media of a sample note readable; an application connects without typing the password again",
    ),
    (
        "⭐1 entrée 2026102201 : comptes « note_links : N/N migrée(s) » cohérents avec les notes "
        "synchronisées avant la mise à jour",
        "⭐1 entry 2026102201: the « note_links : N/N migrée(s) » counts match the notes synced before the upgrade",
    ),
    (
        "⭐3 côté Odoo : la tâche #N porte le nouveau titre, aucune seconde tâche",
        "⭐3 in Odoo: task #N carries the new title, no second task",
    ),
    ("⭐4 côté Odoo : la tâche est dans le projet choisi", "⭐4 in Odoo: the task is in the chosen project"),
    (
        "⭐5 deux serveurs : une tâche par serveur, sans échange d'ids",
        "⭐5 two servers: one task per server, no ids swapped",
    ),
    (
        "⭐6 côté Odoo : la tâche créée hors ligne n'existe qu'une fois",
        "⭐6 in Odoo: the task created offline exists once only",
    ),
    (
        "⭐7 conflit : même titre modifié dans l'app et dans Odoo, choix champ par champ",
        "⭐7 conflict: same title edited in the app and in Odoo, field-by-field choice",
    ),
    (
        "⭐8 photo, audio et vidéo joints une seule fois à la tâche",
        "⭐8 photo, audio and video attached to the task once only",
    ),
)


def _server(ctx) -> str:
    return ctx.require_config(
        "UIA_SYNC_SERVER", tr("serveur à choisir dans le panneau", "the server to pick in the panel")
    )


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
    took = time.monotonic() - started
    ctx.log(tr(f"accueil atteint en {took:.1f}s", f"home reached in {took:.1f}s"))


def check_resync_keeps_link(ctx) -> None:
    """⭐3 app side: retitle a linked note, push it, the link id does not change."""
    server = _server(ctx)
    d = ctx.device
    title = unique_title("uia-s3")
    status, label = app.create_and_sync_task(d, server, title, ctx.config.get("UIA_SYNC_PROJECT", ""))
    if status != "synced":
        raise UiError(tr(f"première synchro : {label!r}", f"first sync: {label!r}"))
    before = _linked(ctx, server)
    if len(before) != 1:
        raise UiError(tr(f"un lien attendu : {before}", f"one link expected: {before}"))
    new_title = app.append_to_title(d, "x2")
    status, label = app.wait_sync_status(d, {"pending"}, timeout=15)
    ctx.log(tr(f"après modification : {label}", f"after edit: {label}"))
    button = app.sync_button(d)
    if button is None:
        raise UiError(tr("bouton de synchro introuvable", "sync button not found"))
    d.tap(button)  # a short tap pushes: the note's task is already chosen
    status, label = app.wait_sync_settled(d)
    if status != "synced":
        raise UiError(tr(f"resynchro : {label!r}", f"resync: {label!r}"))
    after = _linked(ctx, server)
    if after != before:
        raise UiError(tr(f"lien changé : {before} → {after}", f"link changed: {before} → {after}"))
    ctx.log(tr(f"« {new_title} » toujours liée à #{after[0]}", f"« {new_title} » still linked to #{after[0]}"))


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
        raise UiError(tr("« Projet de la nouvelle tâche » absent", "« Projet de la nouvelle tâche » not offered"))
    if project:
        app.choose_project(d, row, project)
        row = app.find_server(app.panel_servers(app.wait_panel_loaded(d)), server)
        if row.project_select is None or row.project_select.text != project:
            shown = row.project_select.text if row.project_select else None
            raise UiError(
                tr(
                    f"projet affiché : {shown!r}, attendu {project!r}",
                    f"project shown: {shown!r}, expected {project!r}",
                )
            )
    else:
        default = row.project_select.text
        ctx.log(
            tr(
                f"UIA_SYNC_PROJECT vide : projet par défaut « {default} »",
                f"UIA_SYNC_PROJECT empty: default project « {default} »",
            )
        )
    app.confirm_panel(d)
    status, label = app.wait_sync_settled(d)
    if status != "synced" or server.rstrip("/") not in label:
        raise UiError(tr(f"statut : {label!r}", f"status: {label!r}"))
    ids = _linked(ctx, server)
    if len(ids) != 1:
        raise UiError(tr(f"un lien attendu : {ids}", f"one link expected: {ids}"))
    ctx.log(tr(f"« {title} » → tâche #{ids[0]}", f"« {title} » → task #{ids[0]}"))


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
        raise ScenarioSkipped(
            tr("adb par le réseau : le mode avion couperait adb", "adb over the network: airplane mode would cut adb")
        )
    if d.airplane_mode():
        raise ScenarioSkipped(tr("mode avion déjà actif", "airplane mode already on"))
    title = unique_title("uia-s6")
    app.reset_to_home(d)
    app.open_notes_list(d)
    app.create_note(d, title)
    try:
        d.set_airplane_mode(True)
        if not _wait_network(d, offline=True):
            raise ScenarioSkipped(
                tr(
                    "un réseau reste actif en mode avion (Wi-Fi gardé ?)",
                    "a network stays up in airplane mode (Wi-Fi kept?)",
                )
            )
        time.sleep(2)  # the app hears the change through its network listener
        app.open_panel(d)
        app.select_only_server(d, server)
        row = app.tick_only_task(d, server)
        if row.project_select is not None and row.project_select.text == app.PANEL_LATER:
            # "Choose later" would leave the creation waiting for an online tap
            app.choose_project(d, row, app.PANEL_NO_PROJECT)
        app.confirm_panel(d)
        status, label = app.wait_sync_settled(d, timeout=30)
        ctx.log(tr(f"hors ligne : {label}", f"offline: {label}"))
        if status != "pending":
            raise UiError(
                tr(
                    f"attendu « Modifications en attente », lu {label!r}",
                    f"expected « Modifications en attente », read {label!r}",
                )
            )
        app.open_panel(d)
        try:
            queued = app.PANEL_QUEUED in app.find_server(app.panel_servers(app.wait_panel_loaded(d)), server).texts
        finally:
            app.cancel_panel(d)
        if not queued:
            raise UiError(
                tr(f"« {app.PANEL_QUEUED} » absent du panneau", f"« {app.PANEL_QUEUED} » not shown in the panel")
            )
    finally:
        d.set_airplane_mode(False)
    if not _wait_network(d, offline=False, timeout=60):
        raise UiTimeout(tr("le réseau ne revient pas", "the network did not come back"))
    status, label = app.wait_sync_status(d, {"synced", "error", "conflict"}, timeout=120)
    ctx.log(tr(f"réseau revenu : {label}", f"back online: {label}"))
    if status != "synced":
        raise UiError(tr(f"après retour du réseau : {label!r}", f"after reconnect: {label!r}"))
    ids = _linked(ctx, server)
    if len(ids) != 1:
        raise UiError(tr(f"un seul lien attendu : {ids}", f"one link expected: {ids}"))
    ctx.log(tr(f"« {title} » → tâche #{ids[0]}", f"« {title} » → task #{ids[0]}"))


def run(ctx) -> None:
    ctx.check("etoile1_demarrage", lambda: check_boot(ctx))
    ctx.check("etoile1_migrations", lambda: check_sync_migrations(ctx))
    ctx.check("etoile3_resynchro_garde_le_lien", lambda: check_resync_keeps_link(ctx))
    ctx.check("etoile4_premiere_synchro_projet", lambda: check_first_sync_project(ctx))
    ctx.check("etoile6_hors_ligne_une_seule_fois", lambda: check_offline_once(ctx))
    for item in MANUAL:
        ctx.manual(tr(*item))
