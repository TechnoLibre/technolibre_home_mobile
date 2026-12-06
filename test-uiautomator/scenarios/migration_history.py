"""Options › Historique migrations lists the sync migrations, once each, in order.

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

NAME = "migration_history"
TITLE = "Historique des migrations / Migration history"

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
        raise UiError(f"aucune migration lue dans / no migration read in {path}")
    return found


def check_sync_migrations(ctx) -> None:
    """Asserts the history shows every sync migration once, in order, with its description."""
    d = ctx.device
    name, code = d.app_version()
    ctx.log(f"version de l'app / app version: {name} (versionCode {code})")
    source = source_migrations()
    wanted = sorted(v for v in source if SYNC_FIRST <= v <= SYNC_LAST)
    if not wanted:
        raise UiError(f"aucune migration entre / none between {SYNC_FIRST} et {SYNC_LAST} dans {MIGRATIONS_TS}")
    entries = app.history_entries(app.read_migration_history(d))
    if not entries:
        raise UiError("historique vide / empty history")
    ctx.log(f"{len(entries)} entrée(s) dans l'historique / history entries")
    positions = []
    for version in wanted:
        at = [i for i, e in enumerate(entries) if e.version == version]
        if len(at) != 1:
            raise UiError(f"v{version} présente {len(at)} fois / shown {len(at)} times (attendu 1 / expected 1)")
        entry = entries[at[0]]
        if entry.description != source[version]:
            raise UiError(f"v{version} : description {entry.description!r} ≠ source {source[version]!r}")
        positions.append(at[0])
        ctx.log(f"v{entry.from_version} → v{version}  {entry.description}")
    if positions != sorted(positions):
        raise UiError(f"ordre inattendu / unexpected order: {[entries[p].version for p in positions]}")
    last_source, last_phone = max(source), entries[-1].version
    if last_phone != last_source:
        ctx.log(
            f"INFO: dernière migration du téléphone v{last_phone}, de la source v{last_source} "
            "(APK construit d'une autre révision / APK built from another revision)"
        )


def run(ctx) -> None:
    ctx.check("migrations_sync_listees", lambda: check_sync_migrations(ctx))
