"""The media library's screens, as uiautomator sees them, and the album folder a run pushes and removes.

Three pages (``src/components/media/``): the roots page
(``/options/media``, Options › Bibliothèque média) holds Android's limits
in ``#media-roots-limits``, « Ajouter un dossier » (``#media-root-add``),
the box « Tous les médias du téléphone » (``#media-source-phone``) and
« Rebalayer » (``#media-rescan``, disabled while a scan runs); the box
reads unticked until the page has read its roots, which then shows
``#media-roots-list`` or the note ``#media-roots-empty``; the albums
page (``/media``, home shortcut ``#home-shortcut-media``) holds
``#media-open-roots`` always, ``#media-search`` only once an album is
listed, else a note saying the library is empty; an album page holds
« Lire » (``#media-play``) and one button ``#media-track-btn-<i>`` per
track, i in the order shown. A button keeps no child in a dump, so the
title span ``#media-track-<i>`` it wraps is absent: the button names
itself from that span (aria-labelledby), its content-desc.

The box is an ``<input>`` inside a ``<label>``: a uiautomator dump may
give it no state (``checkable="false"``), only a DOM read of a debug build
does; phone_source_on then returns None.

The pure functions (wav_silence, album_dir, is_own_album_dir,
track_labels, play_disabled, phone_source_on, limits_shown, roots_loaded,
albums_state)
take data or a dump and return data; the others drive the phone. Writes on
the phone go only to album_dir(stamp), a folder under /sdcard/Music named
by the run's time; remove_album refuses any other path.
"""

from __future__ import annotations

import re
import shlex
import struct
import tempfile
import time
import urllib.parse
from pathlib import Path

from . import app, options
from .device import Device
from .errors import UiError
from .lang import tr
from .nodes import Node, find_all

# ── Labels and ids (src/i18n/fr.ts, src/components/media/) ───────────────

ROW_ID = "media-library"  # the Options row's id (optionsRegistry.ts)
ROW_TITLE = "Bibliothèque média"  # options.media_library: the row link's content-desc
SEARCH = "musique"  # a word of options.keywords.media-library, ASCII, typed into the Options search
LIMITS_ID = "media-roots-limits"  # the section that says Android's limits
LIMITS_START = "Depuis Android 11"  # media.roots.limits, its first words
ADD_ID = "media-root-add"
ADD_LABEL = "Ajouter un dossier"  # media.roots.add
PHONE_ID = "media-source-phone"  # the box « Tous les médias du téléphone »
#: The roots list and the note media.roots.empty: either shows once the roots page has read its roots.
ROOTS_LOADED_IDS = ("media-roots-list", "media-roots-empty")
RESCAN_ID = "media-rescan"  # « Rebalayer », on the roots page and on the albums page once a root exists
SHORTCUT_ID = "home-shortcut-media"  # the home card « Médias »
ALBUMS_ID = "media-albums"
OPEN_ROOTS_ID = "media-open-roots"  # « Choisir des dossiers », always on the albums page
SEARCH_ID = "media-search"  # the albums' search field, shown once an album is listed
ALBUM_ID = "media-album"
PLAY_ID = "media-play"
TRACK_BUTTON_PREFIX = "media-track-btn-"  # a track's button, named by its title (aria-labelledby)
#: media.albums.empty_roots, media.albums.empty: the albums page once loaded with no album.
EMPTY_NOTES = ("Aucun dossier dans la bibliothèque.", "Aucun album : aucun fichier audio ou vidéo trouvé.")

MUSIC_DIR = "/sdcard/Music"
ALBUM_PREFIX = "UIA media"
#: The files push_album writes, and the labels the album shows for them (no tag: the name without .wav).
TRACK_FILES = ("2 - Deux.wav", "10 - Dix.wav")
TRACK_LABELS = ["2 - Deux", "10 - Dix"]
SCAN_ACTION = "android.intent.action.MEDIA_SCANNER_SCAN_FILE"

#: Seconds Android's media index is given after the scan broadcasts, before the app rescans.
INDEX_SETTLE = 3.0
#: Seconds a scan of the library, or the album it brings, is waited for.
SCAN_WAIT = 60.0

_OWN_DIR = re.compile(rf"{re.escape(MUSIC_DIR)}/{ALBUM_PREFIX} \d{{8}}-\d{{6}}")
_TRACK_ID = re.compile(rf"{TRACK_BUTTON_PREFIX}(\d+)")


# ── Pure helpers ─────────────────────────────────────────────────────────


def wav_silence(ms: int = 1000, rate: int = 8000) -> bytes:
    """A RIFF/WAVE file of ms milliseconds of silence: PCM, 16-bit, mono, rate samples a second, every sample 0."""
    samples = rate * ms // 1000
    data = b"\x00\x00" * samples
    header = b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVE"
    fmt = b"fmt " + struct.pack("<IHHIIHH", 16, 1, 1, rate, rate * 2, 2, 16)
    return header + fmt + b"data" + struct.pack("<I", len(data)) + data


def album_dir(stamp: str) -> str:
    """The folder a run pushes its tracks to, stamp being its time as ``%Y%m%d-%H%M%S``."""
    return f"{MUSIC_DIR}/{ALBUM_PREFIX} {stamp}"


def album_name(stamp: str) -> str:
    """The album's name in the app: the folder's own name."""
    return album_dir(stamp).rsplit("/", 1)[-1]


def is_own_album_dir(path: str) -> bool:
    """Whether path is exactly a folder album_dir gives, nothing above it, nothing below, no ``..``."""
    return _OWN_DIR.fullmatch(path) is not None


def _bare(resource_id: str) -> str:
    return resource_id.split(":id/", 1)[-1]


def track_labels(nodes: list[Node]) -> list[str]:
    """The names of the ``media-track-btn-<i>`` buttons, by i: the album's tracks in the order the page numbers them.

    A button's name is its content-desc (aria-labelledby gives it), or its
    text where a dump puts the name there.
    """
    found = []
    for n in nodes:
        m = _TRACK_ID.fullmatch(_bare(n.resource_id))
        if m is not None:
            found.append((int(m.group(1)), n.content_desc or n.text))
    return [text for _, text in sorted(found)]


def play_disabled(nodes: list[Node]) -> bool | None:
    """Whether « Lire » is disabled; None when the dump holds no ``media-play``."""
    found = find_all(nodes, resource_id=PLAY_ID)
    return None if not found else not found[0].enabled


def phone_source_on(nodes: list[Node]) -> bool | None:
    """Whether « Tous les médias du téléphone » is ticked; None without the box or when the dump gives no state."""
    found = find_all(nodes, resource_id=PHONE_ID)
    if not found or not found[0].checkable:
        return None
    return found[0].checked


def limits_shown(nodes: list[Node]) -> bool:
    """Whether the limits section, or a node under it, reads a text starting with LIMITS_START."""
    found = find_all(nodes, resource_id=LIMITS_ID)
    if not found:
        return False
    under = [found[0], *options.descendants(nodes, found[0])]
    return any(n.text.startswith(LIMITS_START) for n in under)


def roots_loaded(nodes: list[Node]) -> bool:
    """Whether the roots page has read its roots: its list or its empty note shown, so the box says the stored state."""
    return any(find_all(nodes, resource_id=rid) for rid in ROOTS_LOADED_IDS)


def albums_state(nodes: list[Node]) -> str | None:
    """The albums page once loaded: ``"listed"`` (search field shown), ``"empty"`` (an empty note), else None."""
    if find_all(nodes, resource_id=SEARCH_ID):
        return "listed"
    if any(n.text in EMPTY_NOTES for n in nodes):
        return "empty"
    return None


# ── Phone ────────────────────────────────────────────────────────────────


def _wait(d: Device, ready, timeout: float, what: tuple[str, str]) -> list[Node]:
    """Dumps until ready(nodes) holds; UiError naming what after timeout seconds."""
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        if ready(nodes):
            return nodes
        if time.monotonic() > deadline:
            raise UiError(tr(f"{what[0]} après {timeout:.0f}s", f"{what[1]} after {timeout:.0f}s"))
        time.sleep(0.5)


def open_roots(d: Device) -> list[Node]:
    """From anywhere: Options searched for SEARCH, the row « Bibliothèque média » touched.

    Returns the roots page's dump once roots_loaded holds, so the box reads
    the stored state rather than the unticked one shown before the read.
    """
    options.open_page(d, app.reset_to_home(d))
    nodes = options.search(d, SEARCH)
    if not find_all(nodes, resource_id=ROW_ID):
        raise UiError(
            tr(
                f"la recherche « {SEARCH} » ne montre pas la ligne « {ROW_TITLE} »",
                f"the search « {SEARCH} » does not show the row « {ROW_TITLE} »",
            )
        )
    options.open_row(d, ROW_TITLE)
    return _wait(
        d,
        lambda nodes: bool(find_all(nodes, resource_id=ADD_ID)) and roots_loaded(nodes),
        options.SETTLE,
        ("la page des dossiers ne se charge pas", "the folders page does not load"),
    )


def open_albums(d: Device) -> list[Node]:
    """From anywhere: the home card « Médias » touched; the albums page's dump once it has loaded."""
    home = app.reset_to_home(d)
    try:
        app.tap_in_view(d, nodes=home, resource_id=SHORTCUT_ID)
    except UiError as exc:
        raise UiError(
            tr(
                f"raccourci « Médias » ({SHORTCUT_ID}) introuvable à l'accueil : {exc}",
                f"shortcut « Médias » ({SHORTCUT_ID}) not found on the home page: {exc}",
            )
        ) from exc
    return _wait(
        d,
        lambda nodes: bool(find_all(nodes, resource_id=OPEN_ROOTS_ID)) and albums_state(nodes) is not None,
        options.SETTLE,
        ("la page des albums ne se charge pas", "the albums page does not load"),
    )


def rescan(d: Device) -> None:
    """Touches « Rebalayer » of the page shown once it is enabled (a scan running disables it)."""
    nodes = d.wait_dump(timeout=SCAN_WAIT, resource_id=RESCAN_ID, enabled=True)
    app.tap_in_view(d, nodes=nodes, resource_id=RESCAN_ID, enabled=True)


def search_albums(d: Device, term: str) -> None:
    """Types term (ASCII) into the albums' search field, emptied first, keyboard closed."""
    d.wait_for(timeout=SCAN_WAIT, resource_id=SEARCH_ID)
    field = app.tap_in_view(d, resource_id=SEARCH_ID)
    d.clear_focused(len(field.text))
    d.type_checked(term, {"resource_id": SEARCH_ID})
    d.hide_keyboard()


def push_album(d: Device, stamp: str, ms: int = 1000) -> str:
    """Writes TRACK_FILES, ms milliseconds of silence each, into album_dir(stamp); returns that folder."""
    path = album_dir(stamp)
    d.shell("mkdir", "-p", shlex.quote(path))
    with tempfile.TemporaryDirectory() as tmp:
        local = Path(tmp) / "silence.wav"
        local.write_bytes(wav_silence(ms))
        for name in TRACK_FILES:
            d.adb("push", str(local), f"{path}/{name}")
    return path


def remove_album(d: Device, path: str) -> None:
    """Deletes path and what it holds; UiError, and nothing run, when path is not one album_dir gives."""
    if not is_own_album_dir(path):
        raise UiError(tr(f"refus de supprimer {path!r}", f"refusing to delete {path!r}"))
    d.shell("rm", "-rf", shlex.quote(path))


def media_scan(d: Device, path: str) -> None:
    """Asks Android's media scanner to read each of TRACK_FILES under path.

    A file present is indexed, a file missing is dropped from the index.
    The URI is percent-encoded (the scanner decodes it back to the path),
    then quoted for the phone's shell.
    """
    for name in TRACK_FILES:
        uri = "file://" + urllib.parse.quote(f"{path}/{name}")
        d.shell("am", "broadcast", "-a", SCAN_ACTION, "-d", shlex.quote(uri))
