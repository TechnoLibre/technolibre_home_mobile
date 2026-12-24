"""The media tags as adb sees them: the album page's card buttons, the QR card, and the tag activity started by hand.

An album page (``src/components/media/album/``) holds « Code QR »
(``#media-album-qr``), which opens the QR generator on a media draft of
that album, and, on a native platform, « Tag NFC » (``#media-album-nfc``).
The QR output names its content « <writer label> · <album name> »: in its
summary line, followed by its size (qr.output_summary), and as the name
(``alt``) of its image. A dump carries no CSS class, so the summary line is
found by that shape and the image by its class and name.

``MediaTagActivity`` is exported: Android dispatches a media tag to it, and
``am start`` reaches it too. An intent that carries no Tag
(``NfcAdapter.EXTRA_TAG``) is dropped by its launch guard before anything
is read, so the forged intent of forged_intent_cmd must play nothing,
open no screen of the app and crash nothing.

The pure functions (forged_intent_cmd, start_error, crash_log_cmd,
crashed, main_screen_focused, qr_caption, qr_image_shown) take data or a
dump and return data; the others read the phone.
"""

from __future__ import annotations

import re
import shlex

from . import qr
from .device import PACKAGE, WINDOW_FOCUS_COMMAND, Device
from .nodes import Node

# ── Ids and labels (src/i18n/fr.ts, src/components/media/album/) ─────────

QR_ID = "media-album-qr"
NFC_ID = "media-album-nfc"  # shown on a native platform only
QR_LABEL = "Code QR"  # media.album.card_qr
WRITER_MEDIA = "Média"  # nfc.writer.media.label: the heading of the QR output's label

#: The tag activity, as ``am start -n`` names it (AndroidManifest.xml).
ACTIVITY = f"{PACKAGE}/.media.MediaTagActivity"
NDEF_DISCOVERED = "android.nfc.action.NDEF_DISCOVERED"
#: The phone's time, as ``date`` writes it for ``logcat -t``.
MARK_FORMAT = "+%m-%d %H:%M:%S.000"

_FOCUS = re.compile(r"mCurrentFocus=Window\{\S+ \S+ ([^}\s]+)")
_MAIN_SCREENS = (f"{PACKAGE}/.MainActivity", f"{PACKAGE}/{PACKAGE}.MainActivity")
_START_ERROR = re.compile(r"^(Error\b|.*Exception\b|.*Permission Denial\b)")


# ── Pure helpers ─────────────────────────────────────────────────────────


def forged_intent_cmd() -> list[str]:
    """The ``am start`` of the tag activity with NDEF_DISCOVERED and no extra: no Tag, no record, no data."""
    return ["am", "start", "-n", ACTIVITY, "-a", NDEF_DISCOVERED]


def start_error(output: str) -> str | None:
    """The first line of ``am start``'s output saying the activity did not start; None when it started.

    A start prints ``Starting: Intent {…}``; a missing or unexported
    activity adds an ``Error…`` line or an exception. An empty output, which
    says nothing of a start, returns "".
    """
    if not output.strip():
        return ""
    for line in output.splitlines():
        if _START_ERROR.match(line.strip()):
            return line.strip()
    return None


def crash_log_cmd(mark: str) -> list[str]:
    """``logcat`` of the AndroidRuntime tag since mark (MARK_FORMAT), quoted for the phone's shell."""
    return ["logcat", "-d", "-s", "AndroidRuntime", "-t", shlex.quote(mark)]


def crashed(logcat: str, package: str = PACKAGE) -> bool:
    """Whether logcat holds a fatal exception of package or of one of its processes (``package:name``)."""
    process = re.compile(rf"\bProcess: {re.escape(package)}(?::[\w.]+)?,")
    return any("AndroidRuntime" in line and process.search(line) for line in logcat.splitlines())


def main_screen_focused(out: str) -> bool:
    """Whether out (WINDOW_FOCUS_COMMAND) names the app's MainActivity, where its web layer draws, as focused."""
    m = _FOCUS.search(out)
    return m is not None and m.group(1) in _MAIN_SCREENS


def qr_caption(nodes: list[Node]) -> str | None:
    """The label of the QR output's summary line, « Média · <album name> » for a media tag; None without one."""
    summary = qr.output_summary(nodes)
    return summary[0] if summary else None


def qr_image_shown(nodes: list[Node], caption: str) -> bool:
    """Whether the dump shows an image named caption (its ``alt``, read as content-desc or text)."""
    return any(n.class_name.endswith("Image") and caption in (n.content_desc, n.text) for n in nodes)


# ── Phone ────────────────────────────────────────────────────────────────


def phone_time(d: Device) -> str:
    """The phone's time in MARK_FORMAT, for crash_log_cmd."""
    return d.shell("date", shlex.quote(MARK_FORMAT)).strip()


def crashed_since(d: Device, mark: str) -> bool:
    """Whether the app crashed on the phone since mark."""
    return crashed(d.shell(*crash_log_cmd(mark), check=False))


def main_screen_shown(d: Device) -> bool:
    """Whether the app's MainActivity holds the focus."""
    return main_screen_focused(d.shell(WINDOW_FOCUS_COMMAND, check=False))
