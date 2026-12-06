"""The scenarios, in the order run.py runs them when none is named."""

from . import create_and_sync, migration_history, sync_stars

SCENARIOS = {module.NAME: module for module in (migration_history, create_and_sync, sync_stars)}
