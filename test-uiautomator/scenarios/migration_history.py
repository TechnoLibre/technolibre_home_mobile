"""Options › Historique des migrations lists the sync migrations, once each, in order.

Read-only: the scenario opens the Options tab, the history dialog, and
closes it with back. It prints the installed app version.

The sync migrations are those whose version lies between SYNC_FIRST and
SYNC_LAST, read at run time from src/services/migrations/index.ts (the
APP_MIGRATIONS list the app runs at start): a migration added in that range
is checked without editing this file. Each must appear exactly once as a
``vFROM → vTO`` entry, in ascending order, with the description the source
gives it.
"""

from __future__ import annotations

import re
from pathlib import Path

from uia import app
from uia.errors import UiError
from uia.lang import tr

NAME = "migration_history"
TITLE = ("Historique des migrations", "Migration history")

# First and last migration creating the sync tables (note_links …
# activities_cache), in src/services/migrations/index.ts.
SYNC_FIRST = 2026102201
SYNC_LAST = 2026102302

MIGRATIONS_TS = Path(__file__).resolve().parents[2] / "src" / "services" / "migrations" / "index.ts"
_MIGRATION_RE = re.compile(r'version:\s*(\d+),\s*description:\s*"((?:[^"\\]|\\.)*)"')


def source_migrations(path: Path = MIGRATIONS_TS) -> dict[int, str]:
    """version → description of every migration in APP_MIGRATIONS, read from the source."""
    found = {int(v): d.replace('\\"', '"') for v, d in _MIGRATION_RE.findall(path.read_text(encoding="utf-8"))}
    if not found:
        raise UiError(tr(f"aucune migration lue dans {path}", f"no migration read in {path}"))
    return found


def check_sync_migrations(ctx) -> None:
    """Asserts the history shows every sync migration once, in order, with its description."""
    d = ctx.device
    name, code = d.app_version()
    ctx.log(tr(f"version de l'app : {name} (versionCode {code})", f"app version: {name} (versionCode {code})"))
    source = source_migrations()
    wanted = sorted(v for v in source if SYNC_FIRST <= v <= SYNC_LAST)
    if not wanted:
        raise UiError(
            tr(
                f"aucune migration entre {SYNC_FIRST} et {SYNC_LAST} dans {MIGRATIONS_TS}",
                f"no migration between {SYNC_FIRST} and {SYNC_LAST} in {MIGRATIONS_TS}",
            )
        )
    entries = app.history_entries(app.read_migration_history(d))
    if not entries:
        raise UiError(tr("historique vide", "empty history"))
    ctx.log(tr(f"{len(entries)} entrée(s) dans l'historique", f"{len(entries)} history entries"))
    positions = []
    for version in wanted:
        at = [i for i, e in enumerate(entries) if e.version == version]
        if len(at) != 1:
            raise UiError(
                tr(f"v{version} présente {len(at)} fois (attendu 1)", f"v{version} shown {len(at)} times (expected 1)")
            )
        entry = entries[at[0]]
        if entry.description != source[version]:
            raise UiError(f"v{version} : description {entry.description!r} ≠ source {source[version]!r}")
        positions.append(at[0])
        ctx.log(f"v{entry.from_version} → v{version}  {entry.description}")
    if positions != sorted(positions):
        order = [entries[p].version for p in positions]
        raise UiError(tr(f"ordre inattendu : {order}", f"unexpected order: {order}"))
    last_source, last_phone = max(source), entries[-1].version
    if last_phone != last_source:
        ctx.log(
            tr(
                f"INFO : dernière migration du téléphone v{last_phone}, de la source v{last_source} "
                "(APK construit d'une autre révision)",
                f"INFO: last migration on the phone v{last_phone}, in the source v{last_source} "
                "(APK built from another revision)",
            )
        )


def run(ctx) -> None:
    ctx.check("migrations_sync_listees", lambda: check_sync_migrations(ctx))
