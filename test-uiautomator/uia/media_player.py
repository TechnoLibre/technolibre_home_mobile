"""The media player as adb sees it: the session Android holds for it, its notification, and the mini-player.

The service plays in a Media3 session that ``dumpsys media_session``
lists under the app's ``package=`` line, its ``PlaybackState`` giving the
state as a number (``state=3``) or, on recent Android versions, as a name
and a number (``state=PLAYING(3)``). Its notification sits on the channel
CHANNEL of ``dumpsys notification``. The mini-player
(``src/components/media/mini_player/``) shows above the navigation on
every page but the player screen: ``#media-mini-open`` holds the playing
file's title and opens the player, ``#media-mini-toggle`` is named
« Pause » while playing and « Lire » otherwise, ``#media-mini-close``
shows only on a queue restored paused.

The pure functions (state_line, session_state, has_media_notification,
mini_title, mini_playing) take a text or a dump and return data; the
others read the phone and change nothing on it.
"""

from __future__ import annotations

import re
import time

from . import notifications
from .device import PACKAGE, Device
from .nodes import Node, find_all

# ── Ids and labels (src/components/media/, src/i18n/fr.ts) ───────────────

PLAYER_ID = "media-player"  # the player screen's root
MINI_ID = "media-mini"
MINI_OPEN_ID = "media-mini-open"
MINI_TOGGLE_ID = "media-mini-toggle"
MINI_CLOSE_ID = "media-mini-close"
PAUSE_LABEL = "Pause"  # media.player.pause: the toggle's name while playing
PLAY_LABEL = "Lire"  # media.player.play: the toggle's name otherwise

#: PlayerNotice.CHANNEL_ID, the channel of the player's notification.
CHANNEL = "erplibre_media"
#: PlaybackState values: android.media.session.PlaybackState.STATE_PAUSED and STATE_PLAYING.
PAUSED = 2
PLAYING = 3

#: Length of each silent file the scenario pushes, in ms: about 1.9 MB at 8 kHz mono 16-bit.
#: Longer than ResumePolicy.END_MARGIN_MS (5 s), so a saved position is not read as the album's end,
#: and long enough that the album still plays through every check.
TRACK_MS = 120_000

#: Seconds between two reads of ``dumpsys``.
POLL = 0.5

_PACKAGE_LINE = re.compile(r"^\s*package=(\S+)\s*$")
_STATE_MARK = "state=PlaybackState {state="
_STATE_VALUE = (re.compile(r"state=(\d+)"), re.compile(r"state=[A-Z_]+\((\d+)\)"))


# ── Pure helpers ─────────────────────────────────────────────────────────


def state_line(dumpsys: str, package: str) -> str | None:
    """The first ``state=PlaybackState {…}`` line of package's session, stripped; None when absent.

    The session's lines run from a line that is exactly ``package=<package>``
    to the next ``package=`` line.
    """
    inside = False
    for line in dumpsys.splitlines():
        m = _PACKAGE_LINE.match(line)
        if m is not None:
            inside = m.group(1) == package
            continue
        if inside and _STATE_MARK in line:
            return line.strip()
    return None


def session_state(dumpsys: str, package: str) -> int | None:
    """The PlaybackState of package's session in ``dumpsys media_session``, as a number; None when absent.

    Reads ``state=<n>`` or ``state=<NAME>(<n>)`` right after
    ``PlaybackState {``.
    """
    line = state_line(dumpsys, package)
    if line is None:
        return None
    rest = line[line.index(_STATE_MARK) + len("state=PlaybackState {") :]
    for pattern in _STATE_VALUE:
        m = pattern.match(rest)
        if m is not None:
            return int(m.group(1))
    return None


def has_media_notification(dumpsys: str, package: str, channel: str = CHANNEL) -> bool:
    """Whether ``dumpsys notification`` lists a record of package on channel."""
    return any(
        r.channel == channel for r in notifications.of_package(notifications.parse_notifications(dumpsys), package)
    )


def mini_title(nodes: list[Node]) -> str | None:
    """The text of ``media-mini-open``, else its name (content-desc); None without the bar."""
    found = find_all(nodes, resource_id=MINI_OPEN_ID)
    if not found:
        return None
    return found[0].text or found[0].content_desc


def mini_playing(nodes: list[Node]) -> bool | None:
    """Whether the mini-player plays, from its toggle's name: « Pause » True, « Lire » False, else None."""
    found = find_all(nodes, resource_id=MINI_TOGGLE_ID)
    if not found:
        return None
    return {PAUSE_LABEL: True, PLAY_LABEL: False}.get(found[0].content_desc)


# ── Phone ────────────────────────────────────────────────────────────────


def read_sessions(d: Device) -> str:
    """The text of ``dumpsys media_session``; "" when the command fails."""
    return d.shell("dumpsys", "media_session", check=False)


def wait_state(d: Device, wanted: int, timeout: float = 10) -> int | None:
    """Reads the app's session state until it is wanted; after timeout seconds, the last state read."""
    deadline = time.monotonic() + timeout
    while True:
        state = session_state(read_sessions(d), PACKAGE)
        if state == wanted or time.monotonic() >= deadline:
            return state
        time.sleep(POLL)


def plays_within(d: Device, seconds: float) -> bool:
    """Whether the app's session reads PLAYING at any read during seconds."""
    deadline = time.monotonic() + seconds
    while True:
        if session_state(read_sessions(d), PACKAGE) == PLAYING:
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(POLL)


def wait_notification(d: Device, timeout: float = 10) -> bool:
    """Whether the player's notification shows within timeout seconds."""
    deadline = time.monotonic() + timeout
    while True:
        if has_media_notification(d.shell("dumpsys", "notification", check=False), PACKAGE):
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(POLL)
