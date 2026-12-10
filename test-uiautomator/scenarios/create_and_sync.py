"""Create a note and send it to a server as a task; the note ends synchronised.

Steps: home › Notes › "Nouvelle note", a unique ASCII title
(``uia-YYYYmmdd-HHMMSS``), then ⋮ › "☁ Cibles et activités…": only the
server UIA_SYNC_SERVER stays selected, only the Task kind ticked, the
project left to the panel's default (or UIA_SYNC_PROJECT), "Synchroniser".
The note must then read "Synchronisé — <server>", and its panel "Lié à #N".

The server and its credentials are NOT typed by the test: the app must
already hold an application for UIA_SYNC_SERVER, with its database
(Applications › pencil; Options › ☁️ Synchronisation Odoo for the sync
options). Without UIA_SYNC_SERVER the scenario is skipped.

Writes: one note on the phone and one task on the server, both kept; the
test never deletes, archives nor uninstalls anything.
"""

from __future__ import annotations

import time

from uia import app
from uia.errors import UiError
from uia.lang import tr

NAME = "create_and_sync"
TITLE = ("Créer une note et la synchroniser", "Create a note and sync it")


def unique_title(prefix: str = "uia") -> str:
    """An ASCII title unique to the second, typable by ``input text``."""
    return f"{prefix}-{time.strftime('%Y%m%d-%H%M%S')}"


def check_create_and_sync(ctx) -> None:
    server = ctx.require_config(
        "UIA_SYNC_SERVER", tr("serveur à choisir dans le panneau", "the server to pick in the panel")
    )
    project = ctx.config.get("UIA_SYNC_PROJECT", "")
    d = ctx.device
    title = unique_title()
    ctx.log(
        f"note « {title} » → {server}" + (tr(f" (projet : {project})", f" (project: {project})") if project else "")
    )
    status, label = app.create_and_sync_task(d, server, title, project)
    ctx.log(tr(f"statut : {label}", f"status: {label}"))
    if status != "synced":
        raise UiError(tr(f"la note n'est pas synchronisée : {label!r}", f"note not synced: {label!r}"))
    if server.rstrip("/") not in label:
        raise UiError(tr(f"synchronisée avec un autre serveur ? {label!r}", f"synced with another server? {label!r}"))
    app.open_panel(d)
    try:
        row = app.find_server(app.panel_servers(app.wait_panel_loaded(d)), server)
        ids = app.linked_ids(row)
    finally:
        app.cancel_panel(d)
    if len(ids) != 1:
        raise UiError(tr(f"attendu un seul « Lié à #N », lu : {ids}", f"expected one « Lié à #N », read: {ids}"))
    ctx.log(
        tr(
            f"tâche #{ids[0]} — la note « {title} » reste sur le téléphone",
            f"task #{ids[0]} — the note « {title} » stays on the phone",
        )
    )


def run(ctx) -> None:
    ctx.check("note_creee_et_synchronisee", lambda: check_create_and_sync(ctx))
