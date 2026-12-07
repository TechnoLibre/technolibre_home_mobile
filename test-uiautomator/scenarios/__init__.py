"""The scenarios, in the order run.py runs them when none is named."""

from . import bench_setup, chat_push, create_and_sync, migration_history, sync_stars

SCENARIOS = {module.NAME: module for module in (bench_setup, migration_history, create_and_sync, sync_stars, chat_push)}
