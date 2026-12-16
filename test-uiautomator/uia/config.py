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

Keys of the chat_push scenario (read by chat_config):

- ``UIA_CHAT_SERVER``: the Odoo 18 server whose chat notifications are
  tested, as the app knows it; defaults to UIA_SYNC_SERVER. The app must
  already hold an application for it (the tests never type credentials
  into the app).
- ``UIA_CHAT_DB``: its database, for the PC's own JSON-RPC logins.
- ``UIA_SELF_LOGIN`` / ``UIA_SELF_PASSWORD``: the account the phone uses on
  that server; the PC logs in with it to check on the server what the
  phone did (a reply, a reaction, a read, a mute) and to undo it.
- ``UIA_PEER_LOGIN`` / ``UIA_PEER_PASSWORD``: a second user of the same
  server, who posts the messages the phone must notify.
- ``UIA_CHAT_CHANNEL``: optional, the id of the discuss.channel the peer
  posts in; default: the direct chat between the two users.
- ``UIA_CHAT_LABEL``: optional, the account's name in Options ›
  Notifications du clavardage when it is not the first DNS label of the
  server's host.
- ``UIA_ALLOW_HTTP``: ``1`` lets the PC's JSON-RPC client reach an
  ``http://`` server; https only otherwise.
- ``UIA_CHAT_WAIT_HOURLY``: ``1`` lets the level 4 check wait up to an hour
  for the hourly poll when the last one is too recent.

Keys of the pull_visible scenario: UIA_SYNC_SERVER, the server its note
is sent to, and the PC's login on it — UIA_CHAT_DB, UIA_SELF_LOGIN and
UIA_SELF_PASSWORD, the account the phone uses there, with which the PC
writes a paragraph into the note's task; UIA_ALLOW_HTTP is honoured.
Without any of them the scenario is skipped.

Keys of the bench_setup scenario, which the ERPLibre mobile test bench
writes with the chat_push keys above (UIA_CHAT_SERVER, UIA_CHAT_DB,
UIA_SELF_LOGIN, UIA_SELF_PASSWORD, UIA_ALLOW_HTTP):

- ``UIA_BENCH_SETUP``: ``1`` lets bench_setup act; without it every check
  is skipped. bench_setup is the one scenario that types a server, a user
  and a password into the app.
- ``UIA_NTFY_LINK``: the ``erplibre-ntfy:setup?…`` link bench_setup pastes
  into the bench account's notification options.

Key of every message:

- ``UIA_LANG``: the language of what the runner and the scenarios print,
  ``fr`` (the default) or ``en`` (see lang).

Key of every screen read:

- ``UIA_FAST_DUMP``: on by default (unset or empty), the app's page is
  then read from its DOM when it can, the other screens by ``uiautomator
  dump`` (see domdump and fast_dump_enabled). ``0``, ``false``, ``no``,
  ``non``, ``faux`` or ``off`` (any case) turns it off: every read of the
  screen is then a ``uiautomator dump``. Any other value leaves it on,
  and run.py says so (fast_dump_unrecognised). When a screen reads wrong, ``run.py
  --compare-dump`` shows what the two reads disagree on.

Key of the nfc_card scenario, which run.py runs only when it is named:

- ``UIA_NFC_CARD``: on (``1``, ``true``, ``yes`` or ``oui``, any case) lets
  nfc_card act; without it every check is skipped. On, a person holds a
  test NFC card when the terminal asks: the card is rewritten, never
  locked nor erased.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from .lang import tr
from .redact import link_secrets

# uia → test-uiautomator → erplibre_home_mobile → mobile → repository root
REPO_ROOT = Path(__file__).resolve().parents[4]
DEFAULT_CONFIG_PATH = REPO_ROOT / "private" / "mobile" / "uiautomator.env"

KNOWN_KEYS = (
    "UIA_SYNC_SERVER",
    "UIA_SYNC_PROJECT",
    "UIA_SERIAL",
    "UIA_CHAT_SERVER",
    "UIA_CHAT_DB",
    "UIA_SELF_LOGIN",
    "UIA_SELF_PASSWORD",
    "UIA_PEER_LOGIN",
    "UIA_PEER_PASSWORD",
    "UIA_CHAT_CHANNEL",
    "UIA_CHAT_LABEL",
    "UIA_ALLOW_HTTP",
    "UIA_CHAT_WAIT_HOURLY",
    "UIA_BENCH_SETUP",
    "UIA_NTFY_LINK",
    "UIA_NFC_CARD",
    "UIA_LANG",
    "UIA_FAST_DUMP",
)

#: The keys chat_config cannot do without, in the order they are reported.
CHAT_REQUIRED = (
    "UIA_CHAT_SERVER",
    "UIA_CHAT_DB",
    "UIA_SELF_LOGIN",
    "UIA_SELF_PASSWORD",
    "UIA_PEER_LOGIN",
    "UIA_PEER_PASSWORD",
)

#: The keys whose value is a secret: masked in every line, error and dump of the run.
SECRET_KEYS = ("UIA_SELF_PASSWORD", "UIA_PEER_PASSWORD", "UIA_NTFY_LINK")


def secret_values(config: dict[str, str]) -> list[str]:
    """The secrets of a configuration: the SECRET_KEYS values, and the token of the ntfy link."""
    values = [config.get(key, "") for key in SECRET_KEYS]
    values += link_secrets(config.get("UIA_NTFY_LINK", ""))
    return [v for v in values if v]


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
            raise ValueError(tr(f"ligne {number} sans « = »", f"line {number} has no « = »"))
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


def _flag(value: str | None) -> bool:
    """Whether a configuration value reads as on: 1, true, yes, oui or vrai, any case."""
    return (value or "").strip().lower() in ("1", "true", "yes", "oui", "vrai")


def _flag_off(value: str | None) -> bool:
    """Whether a configuration value reads as off: 0, false, no, non, faux or off, any case."""
    return (value or "").strip().lower() in ("0", "false", "no", "non", "faux", "off")


def fast_dump_enabled(config: dict[str, str]) -> bool:
    """Whether the screen may be read from the page's DOM: on unless UIA_FAST_DUMP reads as off (see _flag_off)."""
    return not _flag_off(config.get("UIA_FAST_DUMP"))


def fast_dump_unrecognised(config: dict[str, str]) -> bool:
    """Whether UIA_FAST_DUMP holds a value that reads neither as on (empty, on, see _flag) nor as off (_flag_off).

    Such a value leaves the DOM read on (fast_dump_enabled): run.py says so,
    since it was most likely meant to turn it off.
    """
    value = config.get("UIA_FAST_DUMP") or ""
    return value.strip().lower() not in ("", "on") and not _flag(value) and not _flag_off(value)


@dataclass(frozen=True)
class ChatConfig:
    """The chat_push keys, typed. ``missing`` names the required keys left empty, in CHAT_REQUIRED order.

    The passwords are kept out of repr(): a failing check prints its
    arguments, never them.
    """

    server: str
    db: str
    self_login: str
    self_password: str = field(repr=False)
    peer_login: str
    peer_password: str = field(repr=False)
    channel_id: int | None
    label: str
    allow_http: bool
    wait_hourly: bool
    missing: tuple[str, ...]


def chat_config(config: dict[str, str]) -> ChatConfig:
    """The chat_push keys of a load_config() result.

    UIA_CHAT_SERVER falls back to UIA_SYNC_SERVER. UIA_CHAT_CHANNEL must be
    a positive integer when set: anything else raises ValueError naming
    the key, rather than posting into a channel the test did not mean.
    """
    values = dict(config)
    if not values.get("UIA_CHAT_SERVER") and values.get("UIA_SYNC_SERVER"):
        values["UIA_CHAT_SERVER"] = values["UIA_SYNC_SERVER"]
    raw_channel = values.get("UIA_CHAT_CHANNEL", "").strip()
    channel_id = None
    if raw_channel:
        if not raw_channel.isdigit() or int(raw_channel) <= 0:
            raise ValueError(
                tr(
                    f"UIA_CHAT_CHANNEL doit être un id entier : {raw_channel!r}",
                    f"UIA_CHAT_CHANNEL must be an integer id: {raw_channel!r}",
                )
            )
        channel_id = int(raw_channel)
    return ChatConfig(
        server=values.get("UIA_CHAT_SERVER", "").strip(),
        db=values.get("UIA_CHAT_DB", "").strip(),
        self_login=values.get("UIA_SELF_LOGIN", "").strip(),
        self_password=values.get("UIA_SELF_PASSWORD", ""),
        peer_login=values.get("UIA_PEER_LOGIN", "").strip(),
        peer_password=values.get("UIA_PEER_PASSWORD", ""),
        channel_id=channel_id,
        label=values.get("UIA_CHAT_LABEL", "").strip(),
        allow_http=_flag(values.get("UIA_ALLOW_HTTP")),
        wait_hourly=_flag(values.get("UIA_CHAT_WAIT_HOURLY")),
        missing=tuple(k for k in CHAT_REQUIRED if not values.get(k)),
    )
