"""The Maps screens (Cartes, Sources de carte, Zones hors ligne, a track entry) and whether a map is drawn.

Labels are the French texts of ``src/i18n/fr.ts``, key in the comment.

A map frame is MapLibre's ``<canvas aria-label="Map">``: both a
uiautomator dump and a DOM read show it as one node reading « Map »
(MapLibre's own English string), whose bounds are the frame on screen.
A frame that collapsed to 0 px high reads as an invisible node.

Whether the frame shows a map is read on the screen's pixels, as the
person sees it: ``adb exec-out screencap`` without ``-p`` gives a short
header (width, height, pixel format, and since Android 9 a colour space)
then the raw RGBA rows, which parse_screencap reads without decoding a
PNG. frame_stats samples a grid of the frame's inner part, away from the
round buttons down its right edge and the attribution at its bottom, and
drawn() tells a drawn map from an empty frame: a frame mostly dark (the
canvas black, or the page's dark background behind a canvas that draws
nothing) or of one flat colour (a style's background before its tiles,
the page's light background) is not a map.

A frame missing, collapsed or left empty is reported with its geometry
read in the DOM (geometry_text) when the build serves DevTools: the
sizes of the map view, of the container MapLibre draws in with its CSS
position, and of the canvas, where a collapsed container reads
« conteneur 386×0 ».

Android's runtime permission request (android.is_permission_request) in
front of a map screen is the position the screen asks for: wait_screen
and wait_drawn dismiss it by back, which refuses nothing, and the map
shows without a position. In front of the recorder it is the one a
recording needs: wait_recorder skips the check (refuse_permission_prompt)
and leaves the request to a person.

A saved zone of the zones screen has no node of its own: its name, its
« Supprimer la zone » button, its meta line, the style files line when
some are missing, then its parts (a text, a state, at most one button)
follow each other (zones). A zoom picker is a <select>: touched, it opens
a native list of CheckedTextView rows (SELECT_ROW_ID), the zooms below
the minimum disabled.

The Maps screen's camera is read on its map view's root, which carries
the rounded pitch and bearing as ``data-pitch`` and ``data-bearing``, and
``data-position`` while it draws a position; the same read takes follow
from « Suivre la position »'s aria-pressed (CAMERA_EXPRESSION,
camera_angles, camera_has_position, camera_following), through DevTools
on a debug APK only.
The settings page names the active profile by the « Actif » badge after
its name (active_profile).

The gestures guide opens by itself over the Maps screen until it has been
closed, or left open by leaving the screen, once: open_maps closes it
(wait_maps) so every check reaches the screen under it. Its counter « Fiche n sur 7 » is a text; each of its dots
is a button whose label reads the same (guide_card).

The measures banner at the bottom of the map is one button holding its
cells, « Ouvrir le tableau de bord », beside « Masquer les mesures »;
folded, it shows « Afficher les mesures » alone, a state the app keeps.
The cells open the full-screen dashboard (unfold_banner, open_dashboard,
dashboard_shown), which Android back closes. The calibration screen opens
from the settings page's « Calibrer la boussole » and reads the sensor's
accuracy live (compass_accuracy, open_compass).

The pure functions (parse_screencap, frame_stats, drawn, map_frame,
frame_error, geometry_text, preview_state, camera_angles,
camera_has_position, camera_following, active_profile,
settings_missing, guide_shown, guide_card, dashboard_shown,
compass_accuracy, source_items, track_items, note_title_for,
track_share_row, sheet_rows, sheet_offers, labels_hold, in_note_title,
move_confirm_expected, move_query, move_search_field, move_picker_row,
zone_form, zones, part_outcome) take
data and return data; the others drive the phone. Nothing here deletes a
note: the scenario deletes the notes it made with nfc.delete_own_note. A
zone is deleted only by delete_zone, under the name the scenario gave it,
once the confirmation names it.
"""

from __future__ import annotations

import re
import struct
import time
import unicodedata
from dataclasses import dataclass, field

from . import android, app, nfc, webview
from .device import Device
from .errors import ScenarioSkipped, UiError, UiTimeout
from .lang import tr
from .nodes import Node, describe, find_all

# ── Labels (src/i18n/fr.ts) ──────────────────────────────────────────────

HOME_CARD = re.compile(r"(?i)^cartes$")  # map.title on the home card, upper-cased by the CSS
TITLE = "Cartes"  # map.title, the heading of /map
CANVAS = re.compile(r"^Map$")  # MapLibre's aria-label of its canvas (Map.Title, not translated)
LOADING = "Chargement de la carte…"  # map.loading
STYLE_ERROR = "Le style de la carte ne se charge ni du réseau ni du téléphone."  # map.style_error
# map.basemap_offline, a banner over a map that still shows: not a frame error
BASEMAP_OFFLINE = "Fond de carte indisponible hors ligne : la position et les traces restent affichées."
VIEW_ERROR = "La carte ne peut pas être affichée."  # map.view_error, over the frame
NO_WEBGL = "La carte exige WebGL, que cet appareil ne fournit pas."  # map.no_webgl
FRAME_ERRORS = (STYLE_ERROR, VIEW_ERROR, NO_WEBGL)
RECORD = re.compile(r"Enregistrer$")  # map.record, after the ⏺ icon a uiautomator dump may keep
PAUSE = re.compile(r"Pause$")  # map.pause
RESUME = re.compile(r"Reprendre$")  # map.resume
STOP_LABEL = "Arrêter"  # map.stop
STOP_HOLD = "Maintenir pour arrêter"  # map.stop_hold, the button's aria-describedby and the bubble's text
# The three labels below match the name alone or followed by what a WebView
# may append to a node's content-desc: the description, the title, the value.
# A hold of 1 s on STOP stops (HOLD_PRESS_MS), a tap does nothing.
STOP = re.compile(re.escape(STOP_LABEL) + r"(\W+" + re.escape(STOP_HOLD) + ")?$")
LOCK = "Verrouiller l'écran"  # map.lock, aria-label and title of the lock button beside « Arrêter »
LOCK_LABEL = re.compile("^" + re.escape(LOCK) + r"(\W+" + re.escape(LOCK) + ")?$")
UNLOCK = "Glisser jusqu'au bout pour déverrouiller"  # map.unlock_slide, the aria-label of the slide handle
UNLOCK_LABEL = re.compile("^" + re.escape(UNLOCK) + r"(\W+\d+\s*%?)?$")  # role=slider, aria-valuenow 0..100
LOCK_ENABLED = "Verrou d'écran pendant l'enregistrement"  # map.lock_enabled, the setting the lock button needs
LIVE_STATS = re.compile(r"^\d+\.\d\d km · \d+:\d\d:\d\d$")  # map.live_stats
ZONES = "Zones hors ligne"  # map.zones
SOURCES = "Sources de carte"  # map.sources
SETTINGS = "Réglages de la carte"  # map.settings, the third link and the heading of /map/settings
TRACKS = "Traces"  # map.tracks
TRACK_LIVE = " · en cours"  # " · " + map.track_live, at the end of a track row still recording
PERMISSION_DENIED = "L'enregistrement d'une trace exige la localisation précise et les notifications."

SOURCE_ACTIVE = "Active"  # map.source.active, the badge of the active source
SOURCE_PRESET = "Intégrée"  # map.source.preset
SOURCE_USE = "Utiliser"  # map.source.activate
SOURCE_ADD = "Ajouter une source"  # map.source.add, the button and the form's heading
SOURCE_NAME = "Nom"  # map.source.name, the form's first field
SOURCE_SAVE = "Enregistrer"  # map.source.save
SOURCE_CANCEL = "Annuler"  # map.source.cancel
SOURCE_ERROR_NAME = "Un nom est requis."  # map.source.error_name
SOURCE_KIND = re.compile(r"^(Vectorielle \(style\)|Matricielle \(tuiles\)) · ")  # kind_* + max_zoom_value
OPENFREEMAP = "OpenFreeMap"  # PRESET_SOURCES in src/services/map/mapSources.ts
OPENSTREETMAP = "OpenStreetMap"
PRESETS = (OPENFREEMAP, OPENSTREETMAP)

ZONE_SOURCE = "Source : {name}"  # map.zone.source
ZONE_NOT_ALLOWED = "Cette source ne permet pas les téléchargements hors ligne."  # map.zone.not_allowed
ZONE_MIN_ZOOM = "Zoom minimal"  # map.zone.min_zoom
ZONE_MAX_ZOOM = "Zoom maximal"  # map.zone.max_zoom
ZONE_ESTIMATE = re.compile(r"^(\d+) tuiles · environ (\d+(?:\.\d+)?) Mo$")  # map.zone.estimate
ZONE_PARTS = re.compile(r"^(\d+) partie\(s\), chacune lancée séparément")  # map.zone.parts_count
ZONE_TOO_MANY = re.compile(r"^Cette zone demande plus de \d+ téléchargements")  # map.zone.too_many_parts
ZONE_NAME = "Nom de la zone"  # map.zone.name
ZONE_CREATE = "Créer la zone"  # map.zone.create
ZONE_DELETE = "Supprimer la zone"  # map.zone.delete
ZONE_DELETE_CONFIRM = "Supprimer la zone « {name} » et ses tuiles qu'aucune autre zone n'utilise ?"  # delete_confirm
ZONE_ASSETS = "Fichiers de style (libellés, icônes)"  # map.zone.assets
ZONE_ERROR = re.compile(r"^Erreur de zone hors ligne : ")  # map.zone.error, the screen's alert
#: map.zone.part, then the state line when the row has no button left: the
#: page's DOM read merges such a row into one node, « …0.0 MoTéléchargée ».
ZONE_PART = re.compile(r"^(Partie \d+ · \S+ · zoom \d+–\d+ · \d+ tuiles · [\d.]+ Mo)(.*)$")
PART_DONE = "Téléchargée"  # map.zone.state_done
PART_FAILED = re.compile(r"\((\d+) en échec\)$")  # the end of map.zone.progress
PART_START = "Lancer"  # map.zone.start
PART_RESUME = "Reprendre"  # map.zone.resume
PART_CANCEL = "Annuler"  # map.zone.cancel, shown while the part downloads
#: The rows of the native list a <select> opens.
SELECT_ROW_ID = "android:id/text1"

# The round buttons down the map's right edge; a WebView may append the title to the aria-label.
PROFILE_BUTTON = re.compile(r"^Choisir un profil")  # map.profile.choose, opens the profile list
FOLLOW = re.compile(r"^Suivre la position")  # map.follow, a toggle: the screen opens following, a tap turns follow off or on
PROFILE_WALK, PROFILE_BIKE, PROFILE_CAR = "Marche", "Vélo", "Auto"  # map.profile.name_*
PROFILES = (PROFILE_WALK, PROFILE_BIKE, PROFILE_CAR)
PROFILE_ACTIVE = "Actif"  # map.profile.active, the badge after the active profile's name on /map/settings
#: The built-in car profile's pitch (BUILTIN_PROFILES in src/services/map/mapProfiles.ts).
CAR_PITCH = 60
SETTINGS_NORTH = "Nord"  # map.settings.north, the heading of the north choice
NORTH_TRUE = "Nord géographique (vrai)"  # map.settings.north_true
NORTH_MAGNETIC = "Nord magnétique"  # map.settings.north_magnetic
EXPORT_ALL = "Exporter toutes les traces"  # map.export_all, the button of the settings page's last section
#: What the settings page shows, in its order.
SETTINGS_LABELS = (SETTINGS_NORTH, NORTH_TRUE, NORTH_MAGNETIC, *PROFILES, EXPORT_ALL)
#: The Odoo section of the settings page, shown only with a server configured:
#: map.settings.odoo, map.track_upload, map.simplify_label.
ODOO_LABELS = ("Odoo", "Envoyer mes traces à Odoo", "Simplification des traces envoyées à Odoo")

# The gestures guide: a modal dialog over the Maps screen, opened by the round « ? » button.
GUIDE_HELP = re.compile(r"^Aide sur les gestes")  # map.gestures.help, aria-label and title of « ? »
GUIDE_TITLE = "Gestes sur la carte"  # map.gestures.title, the dialog's heading
GUIDE_COUNTER = re.compile(r"^Fiche (\d+) sur (\d+)$")  # map.gestures.counter, also each dot's aria-label
GUIDE_NEXT = "Suivant"  # map.gestures.next
GUIDE_CLOSE = "Fermer"  # map.gestures.close
GUIDE_CARDS = 7  # GESTURE_CARDS in src/components/map/gestures_guide/gestureCards.ts
GUIDE_SECOND = "Recentrer"  # map.gestures.recenter.title, the second card's heading
#: Either ends the wait for the Maps screen: the guide is modal, so a dump may hide the links under it.
MAPS_OR_GUIDE = re.compile("^(" + re.escape(SOURCES) + "|" + re.escape(GUIDE_TITLE) + ")$")

# The measures banner along the map's bottom edge, the full-screen dashboard it opens, and the
# compass calibration screen. A WebView may append a button's title to its aria-label.
MEASURES_OPEN = re.compile(r"^Ouvrir le tableau de bord")  # map.measures.open, the banner's cells as one button
MEASURES_SHOW = re.compile(r"^Afficher les mesures")  # map.measures.show, the folded banner's only button
MEASURES_HIDE = re.compile(r"^Masquer les mesures")  # map.measures.hide, the ▼ that folds the banner
DASHBOARD_TITLE = "Tableau de bord"  # map.dashboard.title, the dashboard's heading
DASHBOARD_CLOSE = re.compile(r"^Retour à la carte")  # map.dashboard.close, the dashboard's ✕
MEASURE_SPEED = "Vitesse"  # map.measure.speed, a cell's label on the banner and on the dashboard
SETTINGS_CALIBRATE = "Calibrer la boussole"  # map.settings.calibrate, the settings page's way to the screen
COMPASS_TITLE = "Calibrer la boussole"  # map.compass.title, the calibration screen's heading
#: map.compass.accuracy_*, the calibration screen's line read live from the sensor; group 1 is the level.
COMPASS_ACCURACY = re.compile(r"^Précision : (en attente du capteur|non fiable|faible|moyenne|bonne)$")
COMPASS_MISSING = "Ce téléphone n'a pas de boussole."  # map.compass.missing, instead of the accuracy line
COMPASS_DONE = "C'est bon : la boussole est calibrée."  # map.compass.done, shown at « bonne »
#: What the calibration screen shows once it read the sensor or found none.
COMPASS_READ = re.compile(COMPASS_ACCURACY.pattern + "|^" + re.escape(COMPASS_MISSING) + "$")

TRACK_ADD_ID = "note__control__track"  # NoteBottomControlsComponent, aria-label track.add
NOTE_MORE_ID = "note__control__more"  # the toggle « Plus » that shows the track control among others
TRACK_ADD_DESC = "Enregistrer une trace GPS"  # track.add
TRACK_OPEN_MAP = re.compile(r"^Ouvrir la trace sur la carte$")  # track.open_map, the preview's aria-label
TRACK_NO_POINTS = "Aucun point enregistré."  # track.no_points
TRACK_STATS = re.compile(r"^\d+\.\d\d km · \d+:\d\d:\d\d · \d+:\d\d:\d\d en mouvement · ")  # track.stats
TRACK_NAME = re.compile(r"^Trajet ")  # track.default_title "Trajet {date}"
NOTE_OPTIONS_ID = "note__control__option"  # NoteTopControlsComponent, aria.note_options
NOTE_SHARE_ID = "note__control__share"  # shown while the note's options are open, button.share
SHARE_CLOSE = "Fermer"  # button.close, the share sheet's last button
# NoteShareSheetComponent.entryLabel of a track: 🗺️ + trackSummary « name — 0.00 km — 0:00:00 »
TRACK_SHARE_ROW = re.compile(r"^🗺\ufe0f? (?P<name>.+) — \d+\.\d\d km — \d+:\d\d:\d\d$")
TRACK_MENU_DESC = "Actions de la trace {name}"  # track.menu.open, the aria-label of a track's ⋯
TRACK_MOVE = "Déplacer vers une autre note…"  # track.menu.move
TRACK_WHERE = "Où est cette trace ?"  # data_map.where.open_track, a row of the ⋯ sheet, not on the entry's face
#: data_map.where.open_named, the aria-label of an inspector button named after its note or track; a track of
#: the Maps list has none, its inspector is a row of its ⋯ sheet.
WHERE_NAMED = "Où est « {title} » ?"
MOVE_SEARCH = "Rechercher une note"  # track.move.search, the picker's field
MOVE_TITLE = "Choisir une note"  # track.move.title, the picker's heading
# track.move.confirm_moves, the first sentence of the move's confirmation
MOVE_CONFIRM_FIRST = (
    "Elle quitte « {source} » et s'ajoute à la fin de « {target} », avec la même identité : rien n'est copié."
)
TRACK_IN_NOTE = re.compile(r"Dans la note « (.+?) »")  # track.menu.in_note, shown outside the track's note
TRACK_RENAME = "Renommer"  # track.menu.rename, a row of every track's ⋯ sheet
SHEET_CANCEL = "Annuler"  # button.cancel, the last button of a ⋯ sheet and of the move picker
#: Classes of a sheet row: a ``<button>``, or one with ``role="menuitem"``, which the WebView reads as a MenuItem.
SHEET_ROW_CLASSES = ("Button", "MenuItem")

# ── The frame's pixels ───────────────────────────────────────────────────

#: Pixel formats of a raw screencap holding 4 bytes per pixel, R G B then A or X.
RGBA_FORMATS = (1, 2)  # PIXEL_FORMAT_RGBA_8888, PIXEL_FORMAT_RGBX_8888
#: The header lengths a raw screencap may have: 12 bytes, 16 with the colour space.
HEADER_SIZES = (12, 16)
#: Samples per side of the grid frame_stats reads.
GRID = 40
#: Fractions of the frame left out on each side: (left, top, right, bottom). The right one keeps out
#: the round buttons stacked down the Maps screen's right edge, 44 CSS px wide and 8 px in: 52 px,
#: under 20 % of any frame 260 CSS px wide or more. The bottom one keeps out the attribution and the
#: measures banner laid along the Maps screen's bottom edge, its big speed and heading included.
INSET = (0.05, 0.15, 0.2, 0.3)
#: A sample whose brightest channel is below this counts as dark.
DARK_LEVEL = 40
#: Above this share of dark samples, the frame is empty.
MAX_DARK = 0.9
#: Above this share of the most common colour (4 bits per channel), the frame is one flat colour.
MAX_DOMINANT = 0.97
#: The same bound for a track preview: zoomed onto a short line, a drawn preview is mostly one colour.
PREVIEW_MAX_DOMINANT = 0.99
#: A flat colour whose every channel reaches this is near white (uniform).
NEAR_WHITE = 0xD0
#: Seconds a frame must stay one flat colour a map can draw (uniform) before it counts as drawn.
UNIFORM_HOLD = 10.0
#: The smallest frame height, in pixels, worth sampling.
MIN_FRAME = 40
#: The narrowest margin, in pixels, beside a map that a page swipe starts in (beside_map).
MIN_MARGIN = 8
#: Seconds a map is given to draw its tiles over the network.
DRAW_TIMEOUT = 45.0
#: Seconds between two screen reads while a map draws.
DRAW_POLL = 1.0
#: Seconds the zones screen is given to report the framed zone (its estimate).
ZONE_FORM_WAIT = 30.0
#: Seconds one zone part is given to end, downloaded or with tiles in error.
PART_WAIT = 90.0
#: Milliseconds a hold on « Arrêter » lasts: the app stops after 1 s held, the rest is margin.
HOLD_PRESS_MS = 1600
#: Milliseconds of the swipe that slides the lock's handle along its track.
UNLOCK_SWIPE_MS = 800
#: Seconds the lock layer is given to go once its handle reached the end of the track.
UNLOCK_WAIT = 3.0
#: Pixels short of the track's right edge where the slide ends: still inside the track.
UNLOCK_END_MARGIN = 4


@dataclass(frozen=True)
class Screen:
    """A raw screencap: its size and its pixels, 4 bytes each, rows from offset on."""

    width: int
    height: int
    data: bytes
    offset: int

    def rgb(self, x: int, y: int) -> tuple[int, int, int]:
        """The red, green and blue of the pixel at (x, y)."""
        i = self.offset + (y * self.width + x) * 4
        return self.data[i], self.data[i + 1], self.data[i + 2]


@dataclass(frozen=True)
class FrameStats:
    """What the samples of a frame hold: their count, the shares of dark ones and of the commonest colour, that colour.

    colour is the middle of the most common colour's 4-bit cell, (0, 0, 0)
    when no sample was read.
    """

    samples: int
    dark: float
    dominant: float
    colour: tuple[int, int, int] = (0, 0, 0)

    def describe(self) -> str:
        hex_colour = "#%02x%02x%02x" % self.colour
        return tr(
            f"{self.samples} points, {self.dark:.0%} sombres, couleur dominante {self.dominant:.0%} ({hex_colour})",
            f"{self.samples} samples, {self.dark:.0%} dark, dominant colour {self.dominant:.0%} ({hex_colour})",
        )


def parse_screencap(raw: bytes) -> Screen:
    """The Screen of ``screencap`` output without ``-p``; ValueError for a size or format it cannot read.

    The header is three little-endian 32-bit words (width, height, pixel
    format), and a fourth (the colour space) since Android 9: its length is
    what the bytes left before width × height × 4 of pixels measure.
    """
    if len(raw) < HEADER_SIZES[0]:
        raise ValueError(tr("capture trop courte", "screen capture too short"))
    width, height, fmt = struct.unpack_from("<III", raw)
    if fmt not in RGBA_FORMATS:
        raise ValueError(tr(f"format de pixel {fmt} non lu", f"pixel format {fmt} not read"))
    offset = len(raw) - width * height * 4
    if offset not in HEADER_SIZES:
        raise ValueError(
            tr(
                f"taille {len(raw)} incohérente avec {width}×{height}",
                f"size {len(raw)} does not match {width}×{height}",
            )
        )
    return Screen(width, height, raw, offset)


def frame_stats(screen: Screen, box: tuple[int, int, int, int], grid: int = GRID) -> FrameStats:
    """The stats of a grid of grid × grid samples inside box (x1, y1, x2, y2), INSET left out, clipped to the screen."""
    x1, y1, x2, y2 = box
    w, h = x2 - x1, y2 - y1
    left, top, right, bottom = INSET
    sx1, sx2 = max(0, x1 + int(w * left)), min(screen.width - 1, x2 - int(w * right))
    sy1, sy2 = max(0, y1 + int(h * top)), min(screen.height - 1, y2 - int(h * bottom))
    if sx2 <= sx1 or sy2 <= sy1:
        return FrameStats(0, 0.0, 0.0)
    counts: dict[tuple[int, int, int], int] = {}
    dark = total = 0
    for j in range(grid):
        y = sy1 + (sy2 - sy1) * j // max(grid - 1, 1)
        for i in range(grid):
            x = sx1 + (sx2 - sx1) * i // max(grid - 1, 1)
            r, g, b = screen.rgb(x, y)
            total += 1
            if max(r, g, b) < DARK_LEVEL:
                dark += 1
            key = (r >> 4, g >> 4, b >> 4)
            counts[key] = counts.get(key, 0) + 1
    key, count = max(counts.items(), key=lambda item: item[1])
    return FrameStats(total, dark / total, count / total, tuple(c * 16 + 8 for c in key))


def drawn(stats: FrameStats, max_dominant: float = MAX_DOMINANT) -> bool:
    """Whether the samples show a map: some were read, not mostly dark, no colour above max_dominant."""
    return stats.samples > 0 and stats.dark <= MAX_DARK and stats.dominant <= max_dominant


def uniform(stats: FrameStats) -> bool:
    """Whether the samples are one flat colour a map can draw: not dark, not near white.

    Water or a wood fills a whole frame at street zoom. A dark frame is a
    canvas that draws nothing; a near-white one is the page's light
    background or a style's background before its tiles: neither counts.
    """
    return stats.samples > 0 and stats.dark <= MAX_DARK and min(stats.colour) < NEAR_WHITE


# ── Pure helpers on a dump ───────────────────────────────────────────────


def map_frame(nodes: list[Node], bottom: int, frame: re.Pattern[str] = CANVAS) -> Node | None:
    """The first visible node frame matches (text or desc) with at least MIN_FRAME pixels above bottom, else None."""
    for n in find_all(nodes, regex=frame):
        x1, y1, x2, y2 = n.bounds
        if n.visible and min(y2, bottom) - y1 >= MIN_FRAME:
            return n
    return None


def beside_map(nodes: list[Node], width: int) -> int:
    """The column of a page swipe that misses the map: the middle of the wider margin beside its canvas.

    MapLibre pans on a swipe that starts on its canvas, so the page under
    it does not scroll. Without a visible canvas, or with one as wide as
    the screen, the column is the middle of the screen.
    """
    canvas = next((n for n in find_all(nodes, regex=CANVAS) if n.visible), None)
    if canvas is None:
        return width // 2
    left, right = canvas.bounds[0], width - canvas.bounds[2]
    if max(left, right) < MIN_MARGIN:
        return width // 2
    return left // 2 if left >= right else canvas.bounds[2] + right // 2


def frame_error(nodes: list[Node]) -> str:
    """The text of a frame error the dump shows (with the detail line after it), or ""."""
    for n in nodes:
        if n.text in FRAME_ERRORS:
            after = nodes[n.index + 1].text if n.index + 1 < len(nodes) else ""
            return f"{n.text} {after}".strip() if after and after not in FRAME_ERRORS else n.text
    return ""


@dataclass(frozen=True)
class SourceItem:
    """One source of the Sources screen: its name, whether it is active or built in, its « Utiliser » button."""

    name: str
    active: bool
    preset: bool
    use: Node | None


def source_items(nodes: list[Node]) -> list[SourceItem]:
    """The sources the Sources screen lists, in order.

    A source's kind line (« Vectorielle (style) · … ») follows its head:
    the name, then its badges (« Intégrée », « Active »). Its « Utiliser »
    button is the first one after the kind line and before the next
    source's name; the active source has none.
    """
    kinds = [n for n in nodes if SOURCE_KIND.match(n.text)]
    heads: list[tuple[int, str, bool, bool]] = []
    for kind in kinds:
        badges: set[str] = set()
        k = kind.index - 1
        while k >= 0 and nodes[k].text in (SOURCE_ACTIVE, SOURCE_PRESET):
            badges.add(nodes[k].text)
            k -= 1
        if k >= 0 and nodes[k].text:
            heads.append((k, nodes[k].text, SOURCE_ACTIVE in badges, SOURCE_PRESET in badges))
    items = []
    for pos, (start, name, active, preset) in enumerate(heads):
        end = heads[pos + 1][0] if pos + 1 < len(heads) else len(nodes)
        use = [n for n in nodes[start:end] if n.text == SOURCE_USE and n.class_name.endswith("Button")]
        items.append(SourceItem(name, active, preset, use[0] if use else None))
    return items


def active_source(nodes: list[Node]) -> str | None:
    """The name of the active source on the Sources screen, or None when none reads active."""
    active = [s.name for s in source_items(nodes) if s.active]
    return active[0] if len(active) == 1 else None


def track_items(nodes: list[Node]) -> list[str]:
    """The texts of the track rows of the Maps screen (« name date · 0.00 km[ · en cours] »), newest first."""
    return [n.text for n in nodes if TRACK_NAME.match(n.text) and n.class_name.endswith("ToggleButton")]


def note_title_for(track_row: str, note_descs: list[str]) -> str | None:
    """The note title a track row starts with, among the note list's « Ouvrir la note : … » descs.

    A track recorded from the Maps screen names its note as itself, and
    its row reads that name, a space, then its date and distance. The
    longest title that starts the row wins; None when none does.
    """
    prefix = app.OPEN_NOTE_DESC.format(title="")
    titles = [d[len(prefix) :] for d in note_descs if d.startswith(prefix)]
    hits = [t for t in titles if t and track_row.startswith(t + " ")]
    return max(hits, key=len) if hits else None


def track_share_row(nodes: list[Node]) -> str | None:
    """The track row of the share sheet (« 🗺️ name — 0.00 km — 0:00:00 »), or None."""
    for n in nodes:
        if TRACK_SHARE_ROW.match(n.text.strip()):
            return n.text.strip()
    return None


def _sheet_row(node: Node) -> bool:
    """A button or a menu item: the WebView reads a sheet row (``role="menuitem"``) as ``android.view.MenuItem``."""
    return node.class_name.endswith(SHEET_ROW_CLASSES)


def sheet_rows(nodes: list[Node]) -> list[str]:
    """The labels of the buttons and menu items of the dump, in order: the rows of an open ⋯ sheet, then « Annuler »."""
    return [(n.text or n.content_desc).strip() for n in nodes if _sheet_row(n) and (n.text or n.content_desc).strip()]


def labels_hold(nodes: list[Node], needle: str) -> bool:
    """Whether needle is in the text or in the content-desc of one of nodes.

    The WebView reads a button's visible text as ``text`` and its
    aria-label as ``content_desc``; a node can carry both, different, and
    either one alone names the control.
    """
    return any(needle in n.text or needle in n.content_desc for n in nodes)


def sheet_offers(nodes: list[Node], needle: str) -> bool:
    """Whether a button or menu item of the dump holds needle in its text or its content-desc (labels_hold)."""
    return labels_hold([n for n in nodes if _sheet_row(n)], needle)


def in_note_title(rows: list[str]) -> str | None:
    """The note title of the « Dans la note « … » » row, or None when the sheet has none."""
    for row in rows:
        m = TRACK_IN_NOTE.search(row)
        if m:
            return m.group(1)
    return None


def move_confirm_expected(message: str, source: str, target: str) -> bool:
    """Whether the move's confirmation opens on the sentence that names both notes."""
    return message.startswith(MOVE_CONFIRM_FIRST.format(source=source, target=target))


def move_query(title: str) -> str:
    """What to type in the picker's search to find title: its accents dropped, cut at the first untypable character.

    The picker matches its query without case nor accents
    (moveCandidates), so « déc. » is found by « dec. »; ``input text``
    types printable ASCII only (textinput), so a character still outside
    it once folded (a narrow no-break space of a date) ends the query.
    """
    folded = "".join(c for c in unicodedata.normalize("NFD", title) if not unicodedata.combining(c))
    typable = re.match(r"[ -~]*", folded).group(0)
    return typable.rstrip()


def move_search_field(nodes: list[Node]) -> Node | None:
    """The picker's search field: the EditText labelled « Rechercher une note », else the dump's last EditText.

    The WebView may expose the field's aria-label as its content-desc or
    not at all; the picker is rendered after the note it covers, so its
    field comes after the note's own fields in document order.
    """
    fields = [n for n in nodes if n.class_name.endswith("EditText")]
    named = [n for n in fields if MOVE_SEARCH in (n.text, n.content_desc)]
    if named:
        return named[0]
    return fields[-1] if fields else None


def move_picker_row(nodes: list[Node], title: str) -> Node | None:
    """The picker's row of the note title: the first row after the search field whose text holds title.

    Only the buttons after the field count: before it, the note under the
    picker may show a track named like the target (its ⋯ reads the name).
    """
    field = move_search_field(nodes)
    if field is None:
        return None
    for n in nodes[nodes.index(field) + 1 :]:
        if _sheet_row(n) and title in n.text:
            return n
    return None


# What the first track preview of the page holds: {"map": true} when its
# map view is mounted, else {"map": false, "text": <its placeholder>}
# (map.loading, then track.no_points); null without a preview. Only reads
# the DOM.
PREVIEW_EXPRESSION = (
    "(() => {"
    " const p = document.querySelector('.note-entry-track__preview');"
    " if (!p) return null;"
    " if (p.querySelector('.map-view-component')) return { map: true };"
    " const e = p.querySelector('.note-entry-track__empty');"
    " return { map: false, text: e ? e.textContent.trim() : '' };"
    " })()"
)


def preview_state(value: object) -> str | None:
    """« map », or the placeholder text, of a PREVIEW_EXPRESSION result; None for anything else."""
    if not isinstance(value, dict):
        return None
    if value.get("map") is True:
        return "map"
    text = value.get("text")
    return text if isinstance(text, str) else None


# The Maps screen's map view root's data-pitch, data-bearing and
# data-position, and « Suivre la position »'s aria-pressed, strings or null
# each: {pitch, bearing, position, follow}, all null without a map view.
# Only reads the DOM.
CAMERA_EXPRESSION = (
    "(() => {"
    " const v = document.querySelector('.map-component .map-view-component');"
    " const d = v ? v.dataset : {};"
    " const f = document.querySelector('.map-component__float .map-component__round[aria-pressed]');"
    " return { pitch: d.pitch ?? null, bearing: d.bearing ?? null, position: d.position ?? null,"
    " follow: f ? f.getAttribute('aria-pressed') : null };"
    " })()"
)
_ANGLE = re.compile(r"^-?\d+$")


def camera_angles(value: object) -> tuple[int, int] | None:
    """(pitch, bearing) of a CAMERA_EXPRESSION result; None unless both are strings of whole degrees.

    The bearing is signed, -180 to 180, as MapLibre's getBearing gives it.
    """
    if not isinstance(value, dict):
        return None
    pitch, bearing = value.get("pitch"), value.get("bearing")
    if not all(isinstance(v, str) and _ANGLE.match(v) for v in (pitch, bearing)):
        return None
    return int(pitch), int(bearing)


def camera_has_position(value: object) -> bool:
    """Whether a CAMERA_EXPRESSION result says the map view draws a position (``data-position`` "1")."""
    return isinstance(value, dict) and value.get("position") == "1"


def camera_following(value: object) -> bool | None:
    """Follow as « Suivre la position »'s aria-pressed reads in a CAMERA_EXPRESSION result; None when unread."""
    if not isinstance(value, dict):
        return None
    follow = value.get("follow")
    return True if follow == "true" else False if follow == "false" else None


def ensure_follow(d: Device, value: object) -> bool:
    """Taps « Suivre la position » when value reads follow off; returns whether it tapped.

    The button is a toggle: a follow read on, or not read, is never
    tapped, since the tap would turn follow off.
    """
    if camera_following(value) is not False:
        return False
    app.tap_in_view(d, regex=FOLLOW)
    return True


def _profile_rows(nodes: list[Node]) -> list[tuple[str, bool]]:
    """The profile names the settings page lists, in order, each with whether « Actif » follows it.

    The badge is the next node holding a text, or the end of the name's
    own node when a DOM read joined them.
    """
    rows = []
    for n in nodes:
        text = n.text.strip()
        for name in PROFILES:
            if text == name:
                after = next((m.text.strip() for m in nodes[n.index + 1 :] if m.text.strip()), "")
                rows.append((name, after == PROFILE_ACTIVE))
            elif re.fullmatch(re.escape(name) + r"\s*" + re.escape(PROFILE_ACTIVE), text):
                rows.append((name, True))
    return rows


def active_profile(nodes: list[Node]) -> str | None:
    """The profile the settings page reads « Actif »; None when not exactly one does."""
    active = [name for name, on in _profile_rows(nodes) if on]
    return active[0] if len(active) == 1 else None


def settings_missing(nodes: list[Node]) -> list[str]:
    """The SETTINGS_LABELS the settings page does not show, in their order."""
    shown = {n.text.strip() for n in nodes} | {name for name, _ in _profile_rows(nodes)}
    return [label for label in SETTINGS_LABELS if label not in shown]


def odoo_section_shown(nodes: list[Node]) -> bool:
    """Whether the settings page shows every ODOO_LABELS, each as a whole node text."""
    shown = {n.text.strip() for n in nodes}
    return all(label in shown for label in ODOO_LABELS)


# The geometry of the page's first map view, in CSS pixels: the view
# (.map-view-component), the container MapLibre draws in (.map-view__map)
# with its CSS position, and MapLibre's canvas; null without a map view.
# Only reads the DOM.
GEOMETRY_EXPRESSION = (
    "(() => {"
    " const size = (el) => { if (!el) return null; const r = el.getBoundingClientRect();"
    " return [Math.round(r.width), Math.round(r.height)]; };"
    " const view = document.querySelector('.map-view-component');"
    " if (!view) return null;"
    " const box = view.querySelector('.map-view__map');"
    " return { frame: size(view), container: size(box),"
    " position: box ? getComputedStyle(box).position : null,"
    " canvas: size(view.querySelector('canvas')) };"
    " })()"
)


def guide_shown(nodes: list[Node]) -> bool:
    """Whether the gestures guide is open: its heading shows."""
    return any(n.visible for n in find_all(nodes, text=GUIDE_TITLE))


def guide_card(nodes: list[Node]) -> tuple[int, int] | None:
    """The guide's counter « Fiche n sur total » as (n, total); None when it does not show.

    Only a text counts: each dot is a button whose label reads the same.
    """
    for n in nodes:
        found = GUIDE_COUNTER.match(n.text)
        if found and not _is_button(n):
            return int(found.group(1)), int(found.group(2))
    return None


def dashboard_shown(nodes: list[Node]) -> bool:
    """Whether the full-screen dashboard is open: its heading shows."""
    return any(n.visible for n in find_all(nodes, text=DASHBOARD_TITLE))


def compass_accuracy(nodes: list[Node]) -> str | None:
    """The level the calibration screen reads (« bonne », « en attente du capteur »…); « absente » without a compass.

    None when neither the accuracy line nor COMPASS_MISSING shows.
    """
    for n in nodes:
        text = n.text.strip()
        if text == COMPASS_MISSING:
            return "absente"
        found = COMPASS_ACCURACY.match(text)
        if found:
            return found.group(1)
    return None


def geometry_text(value: object) -> str:
    """GEOMETRY_EXPRESSION's result as « DOM : cadre W×H, conteneur W×H (position P), toile W×H px CSS », or ""."""
    if not isinstance(value, dict):
        return ""

    def size(key: str) -> str:
        v = value.get(key)
        return f"{v[0]}×{v[1]}" if isinstance(v, list) and len(v) == 2 else tr("absent", "missing")

    position = value.get("position")
    return tr(
        f"DOM : cadre {size('frame')}, conteneur {size('container')} (position {position}), "
        f"toile {size('canvas')} px CSS",
        f"DOM: frame {size('frame')}, container {size('container')} (position {position}), "
        f"canvas {size('canvas')} CSS px",
    )


@dataclass
class Part:
    """One part of a saved zone: its text, its state line, and its button when one shows."""

    text: str
    state: str
    button: Node | None


@dataclass
class Zone:
    """One saved zone of the zones screen; assets is the style files' state line, None when it does not show."""

    name: str
    delete: Node
    meta: str
    assets: str | None
    parts: list[Part] = field(default_factory=list)


def _is_button(node: Node) -> bool:
    return node.class_name.endswith("Button")


def zones(nodes: list[Node]) -> list[Zone]:
    """The saved zones the dump lists, in order.

    A zone is its « Supprimer la zone » button: its name is the last text
    before it, its meta line the first text after; up to the next zone's
    name come the style files line (ZONE_ASSETS, then its state) and the
    parts (ZONE_PART, then the state line, then a button when one shows).
    A line without its button may come as one node, its state appended to
    its text (ZONE_PART): the state is read from that node's tail.
    """
    deletes = [i for i, n in enumerate(nodes) if n.text == ZONE_DELETE and _is_button(n)]
    found = []
    for k, i in enumerate(deletes):
        named = next((j for j in range(i - 1, -1, -1) if nodes[j].text and not _is_button(nodes[j])), None)
        end = len(nodes)
        if k + 1 < len(deletes):
            nxt = next(
                (j for j in range(deletes[k + 1] - 1, i, -1) if nodes[j].text and not _is_button(nodes[j])), None
            )
            end = deletes[k + 1] if nxt is None else nxt
        texts = [n for n in nodes[i + 1 : end] if n.text]
        meta = next((n.text for n in texts if not _is_button(n)), "")
        zone = Zone(name=nodes[named].text if named is not None else "", delete=nodes[i], meta=meta, assets=None)
        for pos, n in enumerate(texts):
            part = ZONE_PART.match(n.text)
            if n.text.startswith(ZONE_ASSETS):
                tail = n.text[len(ZONE_ASSETS) :]
                zone.assets = tail or next((m.text for m in texts[pos + 1 :] if not _is_button(m)), "")
            elif part and part.group(2):
                zone.parts.append(Part(part.group(1), part.group(2), None))
            elif part:
                rest = texts[pos + 1 :]
                own = rest[: next((q for q, m in enumerate(rest) if ZONE_PART.match(m.text)), len(rest))]
                state = next((m.text for m in own if not _is_button(m)), "")
                zone.parts.append(Part(n.text, state, next((m for m in own if _is_button(m)), None)))
        found.append(zone)
    return found


def zone_named(nodes: list[Node], name: str) -> Zone | None:
    """The saved zone called name, or None."""
    return next((z for z in zones(nodes) if z.name == name), None)


def part_outcome(part: Part) -> str | None:
    """« done », « failed » (stopped with tiles in error), or None while the part runs or waits."""
    if part.state == PART_DONE:
        return "done"
    running = part.button is not None and part.button.text == PART_CANCEL
    failed = PART_FAILED.search(part.state)
    if not running and failed and int(failed.group(1)) > 0:
        return "failed"
    return None


@dataclass(frozen=True)
class ZoneForm:
    """The new zone's section of the zones screen, for the active source."""

    source: str
    allowed: bool
    estimate: tuple[int, str] | None  # (tiles, Mo) once the map reported its frame
    parts: int | None  # None while none shows, or when the zone needs too many
    too_many: bool
    min_zoom: str
    max_zoom: str


def _control_after(nodes: list[Node], label: str) -> Node | None:
    """The first clickable node after the text label: the control its <label> wraps."""
    at = next((i for i, n in enumerate(nodes) if n.text == label), None)
    return None if at is None else next((n for n in nodes[at + 1 :] if n.clickable), None)


def zone_form(nodes: list[Node]) -> ZoneForm:
    """The new zone's section of the dump (no estimate and no parts while the map reports no frame)."""
    prefix = ZONE_SOURCE.format(name="")
    source = next((n.text[len(prefix) :] for n in nodes if n.text.startswith(prefix)), "")
    estimate = next((m for m in (ZONE_ESTIMATE.match(n.text) for n in nodes) if m), None)
    parts = next((m for m in (ZONE_PARTS.match(n.text) for n in nodes) if m), None)
    low, high = _control_after(nodes, ZONE_MIN_ZOOM), _control_after(nodes, ZONE_MAX_ZOOM)
    return ZoneForm(
        source=source,
        allowed=not any(n.text == ZONE_NOT_ALLOWED for n in nodes),
        estimate=(int(estimate.group(1)), estimate.group(2)) if estimate else None,
        parts=int(parts.group(1)) if parts else None,
        too_many=any(ZONE_TOO_MANY.match(n.text) for n in nodes),
        min_zoom=low.text if low else "",
        max_zoom=high.text if high else "",
    )


def zone_name_field(nodes: list[Node]) -> Node | None:
    """The zone name's field: the first EditText after « Nom de la zone »."""
    at = next((i for i, n in enumerate(nodes) if n.text == ZONE_NAME), None)
    return None if at is None else next((n for n in nodes[at + 1 :] if n.class_name.endswith("EditText")), None)


def zone_error(nodes: list[Node]) -> str:
    """The zones screen's alert « Erreur de zone hors ligne : … », or ""."""
    return next((n.text for n in nodes if ZONE_ERROR.match(n.text)), "")


# ── On the phone ─────────────────────────────────────────────────────────


def page_value(d: Device, expression: str) -> object:
    """The JSON value of expression, evaluated on the app's page through DevTools; None when unreadable.

    expression only reads the DOM. A release APK serves no DevTools: None.
    """
    return webview._read_page(d, expression, webview.evaluate_result, 5.0)


def geometry(d: Device) -> str:
    """The first map view's geometry read in the DOM (geometry_text); "" on a build without DevTools."""
    return geometry_text(page_value(d, GEOMETRY_EXPRESSION))


def read_preview(d: Device) -> str | None:
    """preview_state of the page's first track preview, read in the DOM (debug APK); None when unreadable.

    The preview is a button: neither reader shows what it holds, so its
    state comes from the WebView's DevTools (webview).
    """
    return preview_state(page_value(d, PREVIEW_EXPRESSION))


def dismiss_permission_request(d: Device, nodes: list[Node]) -> bool:
    """Presses back on Android's permission request when nodes show one; returns whether it did.

    Back dismisses the request without refusing (android): the map then
    shows without the position.
    """
    if not android.is_permission_request(nodes):
        return False
    d.back()
    time.sleep(DRAW_POLL)
    return True


def refuse_permission_prompt(nodes: list[Node]) -> None:
    """Raises ScenarioSkipped when Android asks for a permission: the recorder's are never answered."""
    if android.is_permission_request(nodes):
        raise ScenarioSkipped(
            tr(
                "Android demande une permission (localisation ou notifications) : y répondre à la main, puis relancer",
                "Android asks for a permission (location or notifications): answer it by hand, then run again",
            )
        )


def open_maps(d: Device) -> list[Node]:
    """From anywhere: home, then the « Cartes » card; returns the dump once its links show (wait_maps)."""
    home = app.reset_to_home(d)
    card = find_all(home, regex=HOME_CARD)
    d.tap(card[0] if card else d.wait_for(timeout=10, regex=HOME_CARD))
    return wait_maps(d)


def wait_maps(d: Device, timeout: float = 15) -> list[Node]:
    """Waits for the Maps screen's links; returns that dump, the gestures guide closed first when it shows.

    The guide opens by itself with the screen until it has been closed
    once, in the same render as the links: a dump that shows them shows it
    too, or shows only the guide, which is modal. Closing it lets the
    checks reach the screen under it.
    """
    nodes = wait_screen(d, timeout, regex=MAPS_OR_GUIDE)
    if not guide_shown(nodes):
        return nodes
    close_guide(d, nodes)
    return wait_screen(d, timeout, text=SOURCES, class_name="Button")


def open_guide(d: Device) -> list[Node]:
    """On the Maps screen: the round button « Aide sur les gestes »; returns the dump once the guide shows."""
    app.tap_in_view(d, regex=GUIDE_HELP, class_name="Button")
    return d.wait_dump(timeout=10, text=GUIDE_TITLE)


def close_guide(d: Device, nodes: list[Node]) -> None:
    """Closes the gestures guide by its « Fermer » button; returns once its heading is gone."""
    close = [n for n in find_all(nodes, text=GUIDE_CLOSE, class_name="Button") if n.visible]
    if not close:
        raise UiError(tr(f"« {GUIDE_CLOSE} » absent du guide", f"« {GUIDE_CLOSE} » missing from the guide"))
    d.tap(close[-1])
    d.wait_gone(timeout=10, text=GUIDE_TITLE)


def wait_screen(d: Device, timeout: float = 15, **criteria) -> list[Node]:
    """Dumps until criteria match; a permission request in front is dismissed (dismiss_permission_request)."""
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        if not dismiss_permission_request(d, nodes) and find_all(nodes, **criteria):
            return nodes
        if time.monotonic() >= deadline:
            raise _not_found(d, timeout, criteria)
        time.sleep(0.3)


def _not_found(d: Device, timeout: float, criteria: dict) -> UiTimeout:
    """The UiTimeout of a wait for criteria that ran timeout seconds, as Device.wait_dump words it."""
    wanted = describe(criteria)
    return UiTimeout(
        d.redact(tr(f"introuvable après {timeout:.0f}s : {wanted}", f"not found after {timeout:.0f}s: {wanted}"))
    )


def open_map_settings(d: Device) -> list[Node]:
    """The map settings page, from the Maps screen; returns its dump once a profile reads « Actif »."""
    app.tap_in_view(d, text=SETTINGS, class_name="Button")
    return wait_map_settings(d)


def wait_map_settings(d: Device) -> list[Node]:
    """Waits for the map settings page; returns its dump once a profile reads « Actif ».

    The badge is what tells the page from the Maps screen, whose link
    reads « Réglages de la carte » too.
    """
    return wait_screen(d, regex="^(" + "|".join(PROFILES) + r")?\s*" + PROFILE_ACTIVE + "$")


def unfold_banner(d: Device) -> bool:
    """On the Maps screen: taps « Afficher les mesures » when the banner is folded; returns whether it tapped.

    The app stores the fold state, so a caller that got True folds the
    banner again (« Masquer les mesures »). Nothing here waits for the
    cells: a caller records the bool before any wait that can fail.
    """
    nodes = d.dump()
    if not find_all(nodes, regex=MEASURES_SHOW, class_name="Button"):
        return False
    tap_button(d, MEASURES_SHOW, nodes)
    return True


def open_dashboard(d: Device) -> list[Node]:
    """On the Maps screen with the banner unfolded (unfold_banner): taps its cells; returns the dashboard's dump."""
    nodes = d.wait_dump(timeout=10, regex=MEASURES_OPEN, class_name="Button")
    tap_button(d, MEASURES_OPEN, nodes)
    return d.wait_dump(timeout=10, text=DASHBOARD_TITLE)


def open_compass(d: Device) -> list[Node]:
    """The calibration screen, from the Maps screen through its settings page; returns its dump once it read the sensor.

    The settings button and the screen's heading read the same: the
    screen counts as open once its accuracy line or COMPASS_MISSING shows.
    """
    nodes = open_map_settings(d)
    app.tap_in_view(d, nodes=nodes, text=SETTINGS_CALIBRATE, class_name="Button")
    return wait_screen(d, regex=COMPASS_READ)


def choose_profile(d: Device, name: str) -> None:
    """On the Maps screen: the round button « Choisir un profil », then name in its list; returns once it closed.

    The list's rows read the profile's name, after an icon without text.
    """
    app.tap_in_view(d, nodes=d.wait_dump(timeout=10, regex=PROFILE_BUTTON), regex=PROFILE_BUTTON)
    row = re.compile(r"(^|\s)" + re.escape(name) + "$")
    d.tap(d.wait_for(timeout=10, regex=row))
    d.wait_gone(timeout=10, regex=row)


def open_sources(d: Device) -> list[Node]:
    """The Sources screen, from the Maps screen; returns its dump once a source reads active."""
    app.tap_in_view(d, text=SOURCES, class_name="Button")
    return wait_screen(d, text=SOURCE_ACTIVE)


def use_source(d: Device, name: str) -> bool:
    """Makes the source named name the active one through the Sources screen; returns whether it changed.

    UiError when the screen lists no such source or its « Utiliser »
    button is not shown, UiTimeout when it does not read active after.
    """
    open_maps(d)
    nodes = open_sources(d)
    items = {s.name: s for s in source_items(nodes)}
    if name not in items:
        raise UiError(tr(f"source « {name} » absente : {list(items)}", f"source « {name} » missing: {list(items)}"))
    if items[name].active:
        return False
    use = items[name].use
    if use is None or not use.visible:
        raise UiError(tr(f"« {SOURCE_USE} » de « {name} » absent", f"« {SOURCE_USE} » of « {name} » missing"))
    d.tap(use)
    deadline = time.monotonic() + 10
    while active_source(d.dump()) != name:
        if time.monotonic() > deadline:
            raise UiError(
                tr(f"« {name} » non active après « {SOURCE_USE} »", f"« {name} » not active after « {SOURCE_USE} »")
            )
        time.sleep(0.3)
    return True


def wait_drawn(
    d: Device, timeout: float = DRAW_TIMEOUT, frame: re.Pattern[str] = CANVAS, max_dominant: float = MAX_DOMINANT
) -> FrameStats:
    """Waits until the screen's first map frame shows a drawn map (drawn); returns its stats.

    Each round reads the screen, then, when a frame stands above the
    bottom navigation, captures the screen and samples the frame. The
    frame is the node frame matches: the canvas by default, or a track
    entry's preview (TRACK_OPEN_MAP), a button that shows no child, judged
    with its own max_dominant (PREVIEW_MAX_DOMINANT). A frame that stays
    one flat colour a map can draw (uniform: water, a wood) for
    UNIFORM_HOLD seconds counts as drawn too, the same colour throughout;
    the caller reads it on the stats (dominant above max_dominant). Raises
    UiError at once on a frame error the app shows, and after timeout
    seconds naming what the frame held: no frame (a canvas missing or
    0 px high), or the stats of an undrawn one; each adds the map view's
    geometry (geometry) when the build serves it. A permission request in
    front is dismissed (dismiss_permission_request).
    """
    deadline = time.monotonic() + timeout
    last: FrameStats | None = None
    flat_since: float | None = None
    while True:
        nodes = d.dump()
        if dismiss_permission_request(d, nodes):
            nodes = d.dump()
        error = frame_error(nodes)
        if error:
            raise _with_geometry(
                d, tr(f"la carte affiche une erreur : « {error} »", f"the map shows an error: « {error} »")
            )
        shown = map_frame(nodes, app.safe_bottom(d, nodes), frame)
        if shown is not None:
            x1, y1, x2, y2 = shown.bounds
            box = (x1, y1, x2, min(y2, app.safe_bottom(d, nodes)))
            previous, last = last, frame_stats(parse_screencap(d.adb("exec-out", "screencap", timeout=30)), box)
            if drawn(last, max_dominant):
                return last
            same = previous is not None and previous.colour == last.colour
            flat_since = (
                (flat_since if same and flat_since is not None else time.monotonic()) if uniform(last) else None
            )
            if flat_since is not None and time.monotonic() - flat_since >= UNIFORM_HOLD:
                return last
        if time.monotonic() >= deadline:
            if last is None:
                raise _with_geometry(
                    d,
                    tr(
                        f"aucun cadre de carte visible en {timeout:.0f}s (canevas absent ou de hauteur nulle)",
                        f"no visible map frame in {timeout:.0f}s (canvas missing or 0 px high)",
                    ),
                )
            raise _with_geometry(
                d,
                tr(
                    f"cadre {shown.bounds if shown else '?'} non dessiné en {timeout:.0f}s : {last.describe()}",
                    f"frame {shown.bounds if shown else '?'} not drawn in {timeout:.0f}s: {last.describe()}",
                ),
            )
        time.sleep(DRAW_POLL)


def _with_geometry(d: Device, message: str) -> UiError:
    """The UiError of message, followed by the map view's geometry when the DOM can be read."""
    return UiError(" ; ".join(filter(None, (message, geometry(d)))))


def wait_recorder(d: Device, pattern: re.Pattern[str], timeout: float = 20) -> list[Node]:
    """Dumps until a Button matching pattern shows; a permission dialog skips, the app's refusal fails.

    The refusal is the app's alert « L'enregistrement d'une trace exige… »
    or « L'enregistreur de trace a refusé : … »; it is closed by back.
    """
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        refuse_permission_prompt(nodes)
        message = [n.text for n in find_all(nodes, resource_id="android:id/message")]
        if message:
            d.back()
            raise UiError(tr(f"l'app refuse : « {message[0]} »", f"the app refuses: « {message[0]} »"))
        if find_all(nodes, regex=pattern, class_name="Button"):
            return nodes
        if time.monotonic() >= deadline:
            raise _not_found(d, timeout, {"regex": pattern.pattern, "class_name": "Button"})
        time.sleep(0.3)


def tap_button(d: Device, pattern: re.Pattern[str], nodes: list[Node] | None = None) -> None:
    """Taps the first visible Button whose text matches pattern, brought into view first (app.tap_in_view)."""
    app.tap_in_view(d, nodes=nodes, regex=pattern, class_name="Button")


def hold_button(d: Device, pattern: re.Pattern[str], nodes: list[Node] | None = None) -> None:
    """Holds the first visible Button whose text matches pattern HOLD_PRESS_MS, brought into view first.

    The touch stays on the button's centre (app.tap_in_view with hold_ms):
    « Arrêter » acts only on a press held 1 s, a single tap does nothing.
    """
    app.tap_in_view(d, nodes=nodes, hold_ms=HOLD_PRESS_MS, regex=pattern, class_name="Button")


def recorder_state(nodes: list[Node]) -> str:
    """« idle », « recording » or « paused » as the Maps screen's recorder buttons read; "" for any other set.

    Idle shows « Enregistrer » alone; a running recorder « Pause » and
    « Arrêter », a paused one « Reprendre » and « Arrêter ». The buttons
    are read whether the lock layer covers them or not.
    """
    shown = {
        name
        for name, pattern in (("record", RECORD), ("pause", PAUSE), ("resume", RESUME), ("stop", STOP))
        if find_all(nodes, regex=pattern, class_name="Button")
    }
    return {
        frozenset({"record"}): "idle",
        frozenset({"pause", "stop"}): "recording",
        frozenset({"resume", "stop"}): "paused",
    }.get(frozenset(shown), "")


def unlock_handle(nodes: list[Node]) -> Node | None:
    """The lock layer's slide handle: the first visible node labelled UNLOCK, or None when the screen is not locked."""
    return next((n for n in find_all(nodes, regex=UNLOCK_LABEL) if n.visible), None)


def track_right(nodes: list[Node], handle: Node, width: int) -> int:
    """The x of the right edge of the track the handle slides along.

    The track is the handle's parent: the nearest node before it one
    level up, taken when it spans the handle and stops short of the
    screen's right edge. A parent reaching that edge is the full-width
    layer of a dump that dropped the track, not the track: then, as with
    no parent, the layout decides. The layer pads the track equally on
    both sides and the handle starts at the track's left edge, so the
    right edge mirrors the handle's left one across the screen.
    """
    parent = next((n for n in reversed(nodes[: handle.index]) if n.depth < handle.depth), None)
    if parent is not None and parent.bounds[0] <= handle.bounds[0] and handle.bounds[2] < parent.bounds[2] < width:
        return parent.bounds[2]
    return width - handle.bounds[0]


def lock_screen(d: Device) -> list[Node]:
    """Taps the lock button of the Maps screen; returns the dump once the slide handle shows.

    UiError naming the setting when the button does not show: the screen
    offers it only while a track records or pauses, with « Verrou d'écran
    pendant l'enregistrement » on.
    """
    nodes = d.dump()
    if not find_all(nodes, regex=LOCK_LABEL, class_name="Button"):
        raise UiError(
            tr(
                f"bouton « {LOCK} » absent (réglage « {LOCK_ENABLED} » coupé ?)",
                f"« {LOCK} » button missing (setting « {LOCK_ENABLED} » off?)",
            )
        )
    app.tap_in_view(d, nodes=nodes, regex=LOCK_LABEL, class_name="Button")
    return d.wait_dump(timeout=10, regex=UNLOCK_LABEL)


def slide_unlock(d: Device) -> None:
    """Slides the lock's handle to the end of its track; returns once no UNLOCK node shows.

    The swipe runs from the handle's centre to UNLOCK_END_MARGIN pixels
    before the track's right edge (track_right) in UNLOCK_SWIPE_MS, past
    the share of the travel the app asks for. Whether it worked is read on
    the screen: a swipe the WebView loses leaves the layer, and one more
    is made. UiError when no handle shows, or when the layer stays after
    the second swipe.
    """
    width, _ = d.screen_size()
    for attempt in range(2):
        nodes = d.dump()
        handle = unlock_handle(nodes)
        if handle is None:
            if attempt:
                return
            raise UiError(tr(f"poignée « {UNLOCK} » absente", f"« {UNLOCK} » handle missing"))
        x, y = handle.center
        end = track_right(nodes, handle, width) - UNLOCK_END_MARGIN
        d.shell("input", "swipe", str(x), str(y), str(end), str(y), str(UNLOCK_SWIPE_MS))
        try:
            d.wait_gone(timeout=UNLOCK_WAIT, regex=UNLOCK_LABEL)
            return
        except UiTimeout:
            continue
    raise UiError(
        tr(
            "verrou toujours posé après deux glissements de la poignée",
            "lock still on after two slides of the handle",
        )
    )


def open_share_sheet(d: Device) -> list[Node]:
    """In an open note: its options, then « Partager »; returns the dump once the sheet's « Fermer » shows."""
    d.tap(d.wait_for(timeout=10, resource_id=NOTE_OPTIONS_ID))
    d.tap(d.wait_for(timeout=10, resource_id=NOTE_SHARE_ID))
    return d.wait_dump(timeout=15, text=SHARE_CLOSE, class_name="Button")


def close_share_sheet(d: Device, nodes: list[Node]) -> None:
    """Closes the share sheet by its « Fermer » button, the last one of the dump; nothing is shared."""
    close = [n for n in find_all(nodes, text=SHARE_CLOSE, class_name="Button") if n.visible]
    if not close:
        raise UiError(tr(f"« {SHARE_CLOSE} » absent de la feuille", f"« {SHARE_CLOSE} » missing from the sheet"))
    d.tap(close[-1])
    d.wait_gone(timeout=10, text=SHARE_CLOSE, class_name="Button")


# ── Offline zones on the phone ───────────────────────────────────────────


def open_zones(d: Device) -> list[Node]:
    """From anywhere: the Maps screen, then « Zones hors ligne »; returns the dump once its source line shows."""
    open_maps(d)
    app.tap_in_view(d, text=ZONES, class_name="Button")
    return wait_screen(d, regex="^" + re.escape(ZONE_SOURCE.format(name="")))


def wait_zone_form(d: Device, timeout: float = ZONE_FORM_WAIT) -> ZoneForm:
    """Reads the zones screen until its new zone section refuses downloads or shows its estimate; returns it.

    The estimate needs the frame the map reports once drawn. Raises
    UiError after timeout seconds without it.
    """
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        if not dismiss_permission_request(d, nodes):
            form = zone_form(nodes)
            if form.source and (not form.allowed or form.estimate):
                return form
        if time.monotonic() >= deadline:
            raise _with_geometry(
                d,
                tr(
                    f"pas d'estimation de la zone en {timeout:.0f}s (la carte n'a pas donné son cadre)",
                    f"no zone estimate within {timeout:.0f}s (the map gave no frame)",
                ),
            )
        time.sleep(DRAW_POLL)


def pick_max_zoom(d: Device, value: str) -> None:
    """Sets « Zoom maximal » to value through its native list; returns once the list is closed.

    The list opens scrolled to the current value: rows above value are
    brought down by swipes inside the list, rows below up, four swipes at
    most. Raises UiError, the list closed by back, when value is not an
    enabled row.
    """
    d.tap(nfc.bring_into_view(d, lambda ns: _control_after(ns, ZONE_MAX_ZOOM), ZONE_MAX_ZOOM, swipe_x=beside_map))
    rows = d.wait_dump(timeout=10, resource_id=SELECT_ROW_ID)
    for _ in range(5):
        shown = find_all(rows, resource_id=SELECT_ROW_ID)
        row = next((n for n in shown if n.text == value), None)
        if row is not None:
            if not row.enabled:
                d.back()
                raise UiError(tr(f"zoom {value} grisé dans la liste", f"zoom {value} disabled in the list"))
            d.tap(row)
            d.wait_gone(timeout=10, resource_id=SELECT_ROW_ID)
            return
        numbers = [int(n.text) for n in shown if n.text.isdigit()]
        if not numbers:
            break
        x = (shown[0].bounds[0] + shown[0].bounds[2]) // 2
        top, bottom = shown[0].center[1], shown[-1].center[1]
        start, end = (top, bottom) if int(value) < min(numbers) else (bottom, top)
        d.shell("input", "swipe", str(x), str(start), str(x), str(end), "400")
        rows = d.dump()
    d.back()
    raise UiError(tr(f"zoom {value} absent de la liste", f"zoom {value} not in the list"))


def type_zone_name(d: Device, name: str) -> None:
    """Types name in « Nom de la zone », read back (Device.type_checked); nothing is saved yet."""
    d.tap(nfc.bring_into_view(d, zone_name_field, ZONE_NAME, swipe_x=beside_map))
    d.type_checked(name, field=zone_name_field)
    d.hide_keyboard()


def create_zone(d: Device, name: str) -> None:
    """Taps « Créer la zone », the name typed (type_zone_name); returns once zone name is listed.

    Raises UiError when it is not listed 15 seconds after the tap.
    """
    nfc.tap_found(
        d,
        lambda ns: next(iter(find_all(ns, text=ZONE_CREATE, class_name="Button")), None),
        ZONE_CREATE,
        swipe_x=beside_map,
    )
    deadline = time.monotonic() + 15
    while zone_named(d.dump(), name) is None:
        if time.monotonic() > deadline:
            raise UiError(tr(f"zone « {name} » non listée", f"zone « {name} » not listed"))
        time.sleep(DRAW_POLL)


def download_parts(d: Device, name: str, log) -> list[str]:
    """Starts each part of zone name in turn and waits for its end; returns the parts that failed.

    A part not yet downloaded is started by its « Lancer » (or
    « Reprendre »), then read until part_outcome tells done or failed,
    PART_WAIT seconds at most; log receives one line per part. Raises
    UiError when the screen shows its zone error alert, when the zone
    disappears, or when a part neither ends nor fails in time.
    """
    zone = zone_named(d.dump(), name)
    if zone is None:
        raise UiError(tr(f"zone « {name} » absente", f"zone « {name} » not listed"))
    failed = []
    for index in range(len(zone.parts)):

        def start(ns: list[Node], index: int = index) -> Node | None:
            z = zone_named(ns, name)
            part = z.parts[index] if z is not None and index < len(z.parts) else None
            ready = part is not None and part.button is not None and part.button.text in (PART_START, PART_RESUME)
            return part.button if ready else None

        current = zone_named(d.dump(), name)
        if current is None or index >= len(current.parts) or current.parts[index].state != PART_DONE:
            d.tap(nfc.bring_into_view(d, start, f"{PART_START} ({index + 1})", swipe_x=beside_map))
        deadline = time.monotonic() + PART_WAIT
        while True:
            nodes = d.dump()
            error = zone_error(nodes)
            if error:
                raise UiError(error)
            z = zone_named(nodes, name)
            if z is None or index >= len(z.parts):
                raise UiError(tr(f"zone « {name} » disparue", f"zone « {name} » gone"))
            part = z.parts[index]
            outcome = part_outcome(part)
            if outcome:
                log(f"{part.text} — {part.state}")
                if outcome == "failed":
                    failed.append(f"{part.text} ({part.state})")
                break
            if time.monotonic() > deadline:
                raise UiError(
                    tr(
                        f"partie {index + 1} ni finie ni en échec après {PART_WAIT:.0f}s : « {part.state} »",
                        f"part {index + 1} neither done nor failed after {PART_WAIT:.0f}s: « {part.state} »",
                    )
                )
            time.sleep(2.0)
    return failed


def delete_zone(d: Device, name: str) -> None:
    """« Supprimer la zone » of zone name, confirmed only when the dialog names it; returns once it is gone.

    The zones screen is opened first when another one shows. Any other
    confirmation is cancelled by back (nfc.confirm_dialog), which raises
    UiError; so does a zone still listed 15 seconds after.
    """
    if not find_all(d.dump(), text=ZONE_DELETE, class_name="Button"):
        open_zones(d)

    def delete(ns: list[Node]) -> Node | None:
        zone = zone_named(ns, name)
        return zone.delete if zone else None

    d.tap(nfc.bring_into_view(d, delete, ZONE_DELETE, swipe_x=beside_map))
    nfc.confirm_dialog(d, ZONE_DELETE_CONFIRM.format(name=name))
    deadline = time.monotonic() + 15
    while zone_named(d.dump(), name) is not None:
        if time.monotonic() > deadline:
            raise UiError(tr(f"zone « {name} » encore listée", f"zone « {name} » still listed"))
        time.sleep(DRAW_POLL)
