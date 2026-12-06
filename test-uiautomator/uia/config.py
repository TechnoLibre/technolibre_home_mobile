"""Configuration of the scenarios: a private KEY=VALUE file, then the environment.

The file is ``private/mobile/uiautomator.env`` at the root of the ERPLibre
repository (``private/`` is never committed); ``UIA_CONFIG`` points to
another file. An environment variable wins over the same key in the file.

Keys read by the scenarios:

- ``UIA_SYNC_SERVER``: the URL of the server to pick in the sync panel, as
  the panel shows it (the application's URL). The app must already hold an
  application for it with a database (Applications › pencil); the tests
  never type a server, a user or a password.
- ``UIA_SYNC_PROJECT``: optional, the name of a project to choose for the
  new task; without it the panel's default choice stays.
- ``UIA_SERIAL``: optional, the adb serial when several phones are plugged.
"""

from __future__ import annotations

import os
from pathlib import Path

# uia → test-uiautomator → erplibre_home_mobile → mobile → repository root
REPO_ROOT = Path(__file__).resolve().parents[4]
DEFAULT_CONFIG_PATH = REPO_ROOT / "private" / "mobile" / "uiautomator.env"

KNOWN_KEYS = ("UIA_SYNC_SERVER", "UIA_SYNC_PROJECT", "UIA_SERIAL")


def parse_env_file(text: str) -> dict[str, str]:
    """Parses KEY=VALUE lines.

    Blank lines and lines starting with ``#`` are skipped, an ``export ``
    prefix is accepted, and one pair of matching quotes around the value is
    removed. A line without ``=`` raises ValueError with its number.
    """
    values: dict[str, str] = {}
    for number, raw in enumerate(text.splitlines(), start=1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export ") :].lstrip()
        if "=" not in line:
            raise ValueError(f"ligne {number} sans « = » / line {number} has no '='")
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[key] = value
    return values


def load_config(path: Path | None = None, environ: dict[str, str] | None = None) -> dict[str, str]:
    """The file's values (when it exists) overridden by the environment's UIA_* keys.

    path defaults to ``UIA_CONFIG`` from the environment, else
    DEFAULT_CONFIG_PATH. ``_path`` in the result names the file read, or is
    empty when there was none.
    """
    env = os.environ if environ is None else environ
    if path is None:
        path = Path(env["UIA_CONFIG"]) if env.get("UIA_CONFIG") else DEFAULT_CONFIG_PATH
    config: dict[str, str] = {"_path": ""}
    if path.is_file():
        config.update(parse_env_file(path.read_text(encoding="utf-8")))
        config["_path"] = str(path)
    for key, value in env.items():
        if key.startswith("UIA_") and key != "UIA_CONFIG" and value != "":
            config[key] = value
    return config
