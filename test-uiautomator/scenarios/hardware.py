"""Options › Ressources système › Matériel and Options › Lampe, read-only.

The scenario opens the pages and reads them; it never touches the torch
switch, the strength slider, « Aperçu » nor « Tester »: switching the
torch would leave the flash on, or off, as the owner did not set it, and
a preview asks for the camera. Each check may fail alone:

- ``materiel``: Options › « Ressources système », the « Matériel »
  section opened when it is folded, shows at least one camera card
  (« Caméra <id> · <facing> ») and says whether a depth sensor is open
  to apps: the « Capteur de profondeur (ToF / lidar) » row of a camera,
  or the line saying none is; the camera ids are logged;
- ``lampe``: the Options row « Lampe » opens the torch page, whose state
  reads one of « Allumée », « Éteinte », « Indisponible : … » or « Pas de
  lampe sur ce téléphone »; the state is logged.

Left to a person (MANUAL): everything that switches the torch, opens a
preview, vibrates or needs earphones plugged.
"""

from __future__ import annotations

import re

from uia import app, options
from uia.errors import UiError
from uia.lang import tr
from uia.nodes import Node, find_all

from . import resources

NAME = "hardware"
TITLE = (
    "Matériel du téléphone : caméras, profondeur et lampe",
    "Phone hardware: cameras, depth and flashlight",
)

SECTION_TITLE = "Matériel"  # resources.section.hardware
CAMERAS_TITLE = "Caméras"  # resources.hw.cameras: card title, shown only while the section is open
#: A camera card's title (resources.hw.camera.title: « Caméra {id} · {facing} »); group 1 is the id.
CAMERA_TITLE_RE = re.compile(r"^Caméra (\S+) · ")
DEPTH_SENSOR = "Capteur de profondeur (ToF / lidar)"  # resources.hw.depth_sensor
NO_DEPTH = "Aucun capteur de profondeur (lidar, ToF) n'est ouvert aux applis sur ce téléphone."  # resources.hw.no_depth
DEPTH_RE = re.compile(f"^({re.escape(DEPTH_SENSOR)}|{re.escape(NO_DEPTH)})$")
TORCH_ROW = "Lampe"  # options.torch: the Options row's content-desc
#: The torch page's state line (torch.state.*), mapped to the plugin's state.
TORCH_STATES = {
    "Allumée": "on",
    "Éteinte": "off",
    "Indisponible : une caméra utilise le flash": "unavailable",
    "Pas de lampe sur ce téléphone": "none",
}
TORCH_STATE_RE = re.compile("^(" + "|".join(re.escape(text) for text in TORCH_STATES) + ")$")

# Each item is a (French, English) pair.
MANUAL = (
    (
        "Lampe : allumer puis éteindre, le flash suit ; sur Android 13+ avec niveaux, le curseur change l'intensité",
        "Flashlight: on then off, the flash follows; on Android 13+ with levels, the slider changes the brightness",
    ),
    (
        "lampe éteinte depuis les réglages rapides d'Android pendant que Lampe est affichée : la page lit « Éteinte »",
        "torch turned off from Android quick settings while Flashlight is shown: the page reads « Éteinte »",
    ),
    (
        "Lampe quittée allumée : la lampe reste allumée, Matériel affiche « Allumée »",
        "Flashlight left while on: the torch stays on, Hardware shows « Allumée »",
    ),
    (
        "Aperçu sur chaque caméra : la première fois demande la caméra, retour la libère ; "
        "Accueil pendant l'aperçu puis retour : l'aperçu reprend ; "
        "pendant un aperçu, la tuile Lampe des réglages rapides est grisée ou refuse ; "
        "au retour, Matériel relit « Éteinte »",
        "Preview on each camera: the first time asks for the camera, back releases it; "
        "Home during the preview then return: the preview resumes; "
        "during a preview, the quick settings Flashlight tile is greyed out or refuses; "
        "on return, Hardware reads « Éteinte » again",
    ),
    (
        "Matériel ouvert › « Ouvrir la lampe » › Retour › « Ouvrir la lampe », puis éteindre la lampe "
        "depuis les réglages rapides : la page suit, sans « … » figé",
        "Hardware open › « Open the torch » › Back › « Open the torch », then turn the torch off "
        "from quick settings: the page follows, no frozen « … »",
    ),
    (
        "Aperçu, refuser la caméra : un message, une seule demande par toucher ; refuser avec "
        "« Ne plus demander » : le message dit où l'autoriser, sans aucune boucle",
        "Preview, refuse the camera: a message, one request per tap; refuse with « Don't ask again »: "
        "the message says where to allow it, with no loop",
    ),
    (
        "vibreur, mode « Maintenir » : le doigt posé sur « Tester » vibre sans arrêt jusqu'à ce qu'on "
        "le relève, même s'il glisse hors du bouton ; Accueil pendant l'appui arrête la vibration ; "
        "l'appui long n'ouvre ni menu ni sélection de texte",
        "vibrator, « Maintenir » mode: a finger on « Tester » vibrates without a break until lifted, "
        "even when it slides off the button; Home during the press stops it; the long press opens "
        "no menu and selects no text",
    ),
    (
        "vibreur, mode « Maintenir » avec TalkBack : TalkBack lit la note du mode sur « Tester », "
        "le double toucher donne une impulsion",
        "vibrator, « Maintenir » mode with TalkBack: TalkBack reads the mode's note on « Tester », "
        "the double tap gives one pulse",
    ),
    (
        "vibreur, « Maintenir » gardé plus de 30 s : la vibration s'arrête d'elle-même",
        "vibrator, « Maintenir » held past 30 s: the vibration stops by itself",
    ),
    (
        "vibreur : « Impulsion » vibre environ 0,3 s par toucher, « Motif » trois impulsions brèves ; "
        "le curseur change la force",
        "vibrator: « Impulsion » vibrates about 0.3 s per tap, « Motif » three short pulses; "
        "the slider changes the strength",
    ),
    (
        "écouteurs branchés avec Matériel ouvert : une ligne de périphérique apparaît sans quitter la page",
        "earphones plugged with Hardware open: a device row appears without leaving the page",
    ),
    (
        "Lampe épinglée en favori : elle s'ouvre depuis Favoris",
        "Flashlight pinned as a favourite: it opens from Favourites",
    ),
)


def camera_ids(nodes: list[Node]) -> list[str]:
    """The ids of the camera card titles (CAMERA_TITLE_RE), in the dump's order."""
    ids = []
    for n in nodes:
        m = CAMERA_TITLE_RE.match(n.text.strip())
        if m:
            ids.append(m.group(1))
    return ids


def depth_reported(nodes: list[Node]) -> bool:
    """True when a camera shows the depth sensor row, False when the no-depth line shows.

    Raises UiError when the dump shows neither: the section always says
    one or the other once its cameras are read.
    """
    if find_all(nodes, text=DEPTH_SENSOR):
        return True
    if find_all(nodes, text=NO_DEPTH):
        return False
    raise UiError(
        tr("ni capteur de profondeur ni ligne « aucun » affichés", "neither a depth sensor nor the « none » line shown")
    )


def torch_state(nodes: list[Node]) -> str:
    """The torch state the page shows: "on", "off", "unavailable" or "none" (TORCH_STATES).

    Raises UiError when no node reads one of the four state texts.
    """
    for n in nodes:
        state = TORCH_STATES.get(n.text.strip())
        if state is not None:
            return state
    raise UiError(tr("état de la lampe introuvable", "torch state not found"))


def _merged(first: list[str], second: list[str]) -> list[str]:
    """first, then the ids of second it lacks, in their order."""
    return first + [i for i in second if i not in first]


def check_hardware(ctx) -> None:
    """Opens « Matériel » when folded; asserts a camera card and the depth line, logs the ids.

    The section is folded when its « Caméras » card is absent from the
    dump. The cameras and the depth line are scrolled to, which also
    waits for the section's first read; the ids are those of both dumps,
    as the first camera may leave the screen on the way to the depth line.
    """
    d = ctx.device
    nodes = resources.open_resources(d)
    if not find_all(nodes, text=CAMERAS_TITLE):
        app.tap_in_view(d, nodes=nodes, text=SECTION_TITLE)
    d.scroll_to(regex=CAMERA_TITLE_RE)
    ids = camera_ids(d.dump())
    d.scroll_to(regex=DEPTH_RE)
    nodes = d.dump()
    ids = _merged(ids, camera_ids(nodes))
    if not ids:
        raise UiError(tr("aucune carte de caméra", "no camera card"))
    depth = depth_reported(nodes)
    ctx.log(tr(f"caméras : {', '.join(ids)}", f"cameras: {', '.join(ids)}"))
    ctx.log(
        tr(
            "capteur de profondeur ouvert aux applis" if depth else "aucun capteur de profondeur ouvert aux applis",
            "depth sensor open to apps" if depth else "no depth sensor open to apps",
        )
    )


def check_torch(ctx) -> None:
    """Opens Options › « Lampe » and logs the state its page reads; the switch is never touched."""
    d = ctx.device
    options.open_page(d, app.reset_to_home(d))
    options.open_row(d, TORCH_ROW)
    state = torch_state(d.wait_dump(timeout=15, regex=TORCH_STATE_RE))
    ctx.log(tr(f"état de la lampe : {state}", f"torch state: {state}"))


def run(ctx) -> None:
    ctx.check("materiel", lambda: check_hardware(ctx))
    ctx.check("lampe", lambda: check_torch(ctx))
    for item in MANUAL:
        ctx.manual(tr(*item))
