"""The hardware cards of Options › Ressources système, the guides and Options › Lampe.

The scenario opens the pages and mostly reads them; it never touches the
torch switch, the strength slider, a brightness or volume slider, the
vibrator's « Tester », « Aperçu », « Relire », a link, « Copier » nor
the developer options button: switching the torch would leave the flash
on, or off, as the owner did not set it, a preview asks for the camera,
and a link or a copy leaves the app or the clipboard changed. The
guide's text size button and the vibrator's « Vérifier › » are tapped:
the size is not stored, and « Vérifier › » only stores « Boutons et
vibreur » as open, as the checks here store the sections they unfold.
Two checks run a test: the first microphone's « Tester », only when the
microphone access is already granted, so that nothing asks for it and
nothing is recorded; and the button test, with Volume + and Volume −
sent once each, so that the stream they move ends where it began. Each
check may fail alone:

- ``materiel``: Options › « Ressources système », the « Caméras et
  lampe » section unfolded when it is folded, shows at least one camera
  card (« Caméra <id> · <facing> ») and says whether a depth sensor is
  open to apps: the « Capteur de profondeur (ToF / lidar) » row of a
  camera, or the line saying none is; the camera ids are logged;
- ``fiche``: with « Puce et mémoire », « Batterie et charge » and
  « Écran » unfolded, the page shows the cards « Puce », « Mémoire
  vive », « Batterie » and « Caractéristiques », in that order, each
  answered with its first row (waited for while it reads « … »); a card
  missing, still reading or reading « Non disponible » fails; the RAM
  types the chip supports are logged when the card names them;
- ``ecran_reglages``: with « Écran » unfolded, the « Réglages » card
  answers: its « Mise en veille » line reads a delay, « Jamais » or « Non
  disponible » (waited for while it reads « … »); the brightness in %,
  the delay, the ambient light line and whether the app may change the
  brightness are logged, nothing is touched;
- ``curseur_luminosite``: in the same card, the « Luminosité » slider is
  there, enabled when the app may change the brightness and disabled
  when « Autoriser la modification » shows; a row reading « Non
  disponible » instead is logged and passes; the slider is not moved;
- ``son_reglages``: with « Son et micros » unfolded, the « Réglages du
  son » card answers: its « Ne pas déranger » line reads a filter or
  « Non disponible » (waited for while it reads « … »); that line, the
  ringer mode, the music volume and the microphone box are logged,
  nothing is touched;
- ``curseur_volume``: in the same card, the « Musique et médias » slider
  is there with its « N / M » value, disabled only when the note on a
  fixed volume shows; a row reading « Non disponible » instead is logged
  and passes; the slider is not moved;
- ``micros``: in « Son et micros », the « Micros » heading card answers
  with its count, « Micros (N) » (waited for while it reads « Micros »
  alone); the count and the place of each microphone card shown are
  logged; « Tester » is not touched here;
- ``micro_test``: with the microphone access already granted, the first
  microphone's « Tester » shows the « Niveau du micro » meter and turns
  into « Arrêter le test », which stops it: the meter goes and « Tester »
  comes back. A failure line of the test fails the check; the access not
  granted, or no microphone listed, skips it, as « Tester » would then
  ask for the access;
- ``boutons``: with « Boutons et vibreur » unfolded, the « Boutons du
  téléphone » card answers: its « Touches détectées » line reads a list
  of keys, « Aucune » or « Non disponible » (waited for while it reads
  « … »); that line and the tiles of the test grid are logged;
  « Démarrer le test » is not touched here;
- ``test_boutons``: « Démarrer le test » turns into « Arrêter le test »;
  Volume + and Volume −, sent through adb, each light their tile,
  « appuyé ✓ · N fois »; « Arrêter le test » brings « Démarrer le test »
  back, so that Back goes back again. Up comes first, unless a stream
  sits at its maximum and none at 0: the first key then moves nothing
  and the second would lower that stream for good. The volumes of
  « Réglages du son » are read before and after, and any that moved is
  logged so that it can be put back;
- ``guide_reparation``: the Options row « Guide de réparation », under
  « Sécurité & appareil », opens the guide: its title, « Votre téléphone »
  and « Diagnostiquer avant d'ouvrir »; whether the iFixit button
  searches the model or opens iFixit's home page is logged;
- ``guide_taille_texte``: in the same guide, « Agrandir le texte » turns
  into « Diminuer le texte » once tapped, and back into « Agrandir le
  texte » on the second tap; the size is not stored, the page is left as
  it opened;
- ``guide_verifier``: the vibrator's « Vérifier › » of the same guide
  opens Ressources with the « Vibreur » card title wholly on screen,
  without a swipe: the page scrolls to the card by itself;
- ``guide_retour``: Back from there lands on the guide with that same
  « Vérifier › » wholly on screen, without a swipe: the guide returns to
  the checked card rather than to its top;
- ``guide_systeme_libre``: the Options row « Installer un système
  libre » opens the guide, whose « État du chargeur d'amorçage » line
  reads one of the six states; the state and the « Déverrouillage OEM »
  line are logged;
- ``lampe``: the Options row « Lampe » opens the torch page, whose state
  reads one of « Allumée », « Éteinte », « Indisponible : … » or « Pas de
  lampe sur ce téléphone »; the state is logged.

Left to a person (MANUAL): everything that switches the torch, opens a
preview, vibrates, moves the brightness or a volume, changes the ringer
mode or the microphone mute, needs a voice, a finger or a hand on a
button, needs earphones plugged, opens a link or the settings, and the
comparison of the device sheet with the maker's specs.
"""

from __future__ import annotations

import contextlib
import re
import time

from uia import app, options
from uia.device import PACKAGE
from uia.errors import ScenarioSkipped, UiError, UiTimeout
from uia.lang import tr
from uia.nodes import Node, find_all

from . import resources

NAME = "hardware"
TITLE = (
    "Matériel du téléphone : fiche, réglages, tests, caméras, guides et lampe",
    "Phone hardware: device sheet, settings, tests, cameras, guides and flashlight",
)

CAMERAS_TITLE = "Caméras"  # resources.hw.cameras: card title, shown only while its section is open
#: A camera card's title (resources.hw.camera.title: « Caméra {id} · {facing} »); group 1 is the id.
CAMERA_TITLE_RE = re.compile(r"^Caméra (\S+) · ")
DEPTH_SENSOR = "Capteur de profondeur (ToF / lidar)"  # resources.hw.depth_sensor
NO_DEPTH = "Aucun capteur de profondeur (lidar, ToF) n'est ouvert aux applis sur ce téléphone."  # resources.hw.no_depth
DEPTH_RE = re.compile(f"^({re.escape(DEPTH_SENSOR)}|{re.escape(NO_DEPTH)})$")
#: The title of the first section holding the device sheet (resources.section.chip): the
#: cards are looked for after it.
CHIP_SECTION = "Puce et mémoire"
#: The device sheet's cards, in the page's order: (check key, card title, first row label).
#: The title is resources.hw.chip / memory / battery_hw / display, the label
#: resources.hw.chip.name, memory.installed, battery_hw.technology, display.resolution.
CARDS = (
    ("puce", "Puce", "Puce"),
    ("memoire", "Mémoire vive", "Installée"),
    ("batterie", "Batterie", "Technologie"),
    ("ecran", "Caractéristiques", "Résolution"),
)
#: The sections holding the device sheet, by id, each with a text only it shows, and only when open.
SHEET_SECTIONS = (("chip", "Mémoire vive"), ("battery", "Technologie"), ("display", "Caractéristiques"))
SCREEN_TITLE = "Réglages"  # resources.screen.settings: the first card of « Écran »
BRIGHTNESS_LABEL = "Luminosité"  # resources.screen.brightness: the slider's label
TIMEOUT_LABEL = "Mise en veille"  # resources.screen.timeout
LIGHT_LABEL = "Lumière ambiante"  # resources.screen.light
ALLOW_WRITE = "Autoriser la modification"  # resources.screen.allow: shown only without the access
#: The slider's value (« N % »), read among the two texts after BRIGHTNESS_LABEL.
BRIGHTNESS_RE = re.compile(r"^\d{1,3} %$")
#: The timeout line's value (resources.screen.timeout.*), or « Non disponible ».
TIMEOUT_RE = re.compile(r"^(après \d+(\.\d)? (s|min|h)|Jamais|Non disponible)$")
#: The ambient light line's value: a reading (light_value), the wait (light_waiting) or no sensor (light_none).
LIGHT_RE = re.compile(r"^(\d+(\.\d)? lx|En attente d'une mesure…|Aucun capteur de lumière)$")
SOUND_TITLE = "Réglages du son"  # resources.sound.settings: the first card of « Son et micros »
DND_LABEL = "Ne pas déranger"  # resources.sound.dnd
MUSIC_LABEL = "Musique et médias"  # resources.sound.stream.music: its slider's label
MIC_LABEL = "Couper le micro"  # resources.sound.mic: the microphone box's label
#: The Do Not Disturb line's value (resources.sound.dnd.*), or « Non disponible ».
DND_RE = re.compile(r"^(Désactivé|Prioritaires seulement|Alarmes seulement|Silence total|Non disponible)$")
#: A slider's output: « N / M »; a muted stream says « coupé » after its label, hidden from the dump.
VOLUME_RE = re.compile(r"^\d+ / \d+$")
#: The ringer select's options (resources.sound.ringer.*); the select reads as the chosen one.
RINGER_MODES = ("Sonnerie", "Vibreur", "Silencieux")
MICS_TITLE = "Micros"  # resources.mic.heading: the heading card's title while the list is read
#: The heading card's title once read (resources.mic.heading_count).
MICS_HEADING_RE = re.compile(r"^Micros \((\d+)\)$")
#: A microphone card's title (resources.mic.title): its number and its place.
MIC_TITLE_RE = re.compile(r"^Micro (\d+) · (.+)$")
BUTTONS_TITLE = "Boutons du téléphone"  # resources.buttons.heading: the first card of « Boutons et vibreur »
KEYS_LABEL = "Touches détectées"  # resources.buttons.present
#: The test grid's state of a tile not pressed (resources.buttons.idle): the tile's name precedes it.
KEY_IDLE = "pas encore appuyé"
#: A tile's state once pressed (resources.buttons.seen, then count_one or count_other).
KEY_SEEN_RE = re.compile(r"^appuyé ✓ · \d+ fois$")
KEY_START = "Démarrer le test"  # resources.buttons.start
#: The stop button of a running test: the button test's (resources.buttons.stop) and a
#: microphone's (resources.mic.stop) read the same.
TEST_STOP = "Arrêter le test"
VOLUME_UP = "Volume +"  # resources.buttons.key.volume_up: the tile's name
VOLUME_DOWN = "Volume −"  # resources.buttons.key.volume_down, with a minus sign (U+2212)
KEYCODE_VOLUME_UP = 24
KEYCODE_VOLUME_DOWN = 25
#: Seconds Android's volume panel, opened by the keys, is left to fade: a tap where it lies
#: would close it rather than reach the page.
VOLUME_PANEL_WAIT = 4.0
#: The slider of an <input type="range">, as both the DOM read and uiautomator name it.
SLIDER_CLASS = "SeekBar"
BRIGHTNESS_ID = "devres-screen-brightness"  # the brightness slider's id
#: A volume slider's id (devres-sound-<stream>); group 1 is the stream.
STREAM_ID_RE = re.compile(r"^devres-sound-(music|ring|alarm|notification|voice_call|system|accessibility)$")
MUSIC_ID = "devres-sound-music"
VOLUME_FIXED_ID = "devres-sound-fixed"  # the note shown when the phone's volume is fixed (resources.sound.fixed)
MIC_TEST = "Tester"  # resources.mic.test; the vibrator's button, in a later section, reads the same
#: « Tester » and « Arrêter le test » as text, or as a name that goes on with the
#: microphone card's title (aria-labelledby), should the dump give the name.
MIC_TEST_RE = re.compile(rf"^{re.escape(MIC_TEST)}(?: |$)")
TEST_STOP_RE = re.compile(rf"^{re.escape(TEST_STOP)}(?: |$)")
MIC_LEVEL = "Niveau du micro"  # resources.mic.level: the meter's label, shown while a test runs
#: The lines a stopped microphone test leaves (resources.mic.failed.*).
MIC_FAILURES = (
    "Accès au micro refusé : le test en a besoin. Touchez Tester pour le demander de nouveau.",
    "Ce micro n'est plus branché.",
    "Le micro ne s'ouvre pas pour le test : une autre application l'utilise peut-être.",
    "Test arrêté après 2 minutes.",
    "Le test s'est arrêté : le micro ne répond plus.",
)
#: Seconds the meter runs before « Arrêter le test ».
MIC_LISTEN = 2.0
RECORD_AUDIO_RE = re.compile(r"android\.permission\.RECORD_AUDIO: granted=(true|false)")
BUTTONS_HEAD_ID = "res-buttons-head"  # the fold button of « Boutons et vibreur » (resources.section_head_id)
READING = "…"  # a card's line while its read has not answered
UNAVAILABLE = resources.UNAVAILABLE  # a card whose read failed
#: How long the cards and the guides' phone card may read before the check fails.
READ_WAIT = 15
#: resources.hw.memory.chip_supports; group 1 is the chip, group 2 the types.
MEMORY_NOTE_RE = re.compile(r"^La puce (.+) prend en charge la (.+) ; le type exact dépend du téléphone\.$")
#: The guides' titles (guide.repair.title, guide.free_os.title): the content-desc of their
#: Options rows, under « Sécurité & appareil », and the title of their pages.
REPAIR_TITLE = "Guide de réparation"
FREE_OS_TITLE = "Installer un système libre"
PHONE_TITLE = "Votre téléphone"  # guide.repair.phone.title, guide.free_os.phone.title
REPAIR_DIAG = "Diagnostiquer avant d'ouvrir"  # guide.repair.diag.title
#: The text size button (guide.larger, guide.smaller): its label names what a tap does next.
LARGER_RE = re.compile(r"^\s*Agrandir le texte\s*$")
SMALLER_RE = re.compile(r"^\s*Diminuer le texte\s*$")
#: The vibrator's « Vérifier › » by its aria-label (guide.repair.diag.check_aria with
#: guide.repair.diag.vibrator.name), read as content-desc or as text.
CHECK_VIBRATOR_RE = re.compile(r"^Vérifier : Vibreur$")
VIBRATOR_TITLE = "Vibreur"  # resources.hw.vibrator: the card title in Ressources › Boutons et vibreur
#: The iFixit button (guide.repair.links.ifixit / ifixit_generic), as text or as its aria-label.
IFIXIT_MODEL_RE = re.compile(r"^Chercher « .+ » sur iFixit")
IFIXIT_HOME_RE = re.compile(r"^Ouvrir iFixit")
LOCK_LABEL = "État du chargeur d'amorçage"  # guide.free_os.boot.title
OEM_LABEL = "Déverrouillage OEM"  # guide.free_os.unlock.allowed
#: The lock line's value (guide.free_os.boot.*), mapped to the state boot_state.ts names; the
#: first pattern that matches wins, and « Verrouillé » followed by a comma is none of the three. The
#: value may run on with « (d'après <propriété>) » when the dump joins the hint to it.
LOCK_STATES = (
    (re.compile(r"^Verrouillé, système vérifié avec la clé du fabricant"), "locked_maker"),
    (re.compile(r"^Verrouillé, système vérifié avec une clé installée par l'utilisateur"), "locked_user"),
    (re.compile(r"^Verrouillé(?!,)"), "locked"),
    (re.compile(r"^Déverrouillé"), "unlocked"),
    (re.compile(r"^État inconnu \("), "unknown"),
    (re.compile(r"^Non lisible par l'appli"), "unreadable"),
)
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
        "Lampe quittée allumée : la lampe reste allumée, Caméras et lampe affiche « Allumée »",
        "Flashlight left while on: the torch stays on, Cameras and torch shows « Allumée »",
    ),
    (
        "Aperçu sur chaque caméra : la première fois demande la caméra, retour la libère ; "
        "Accueil pendant l'aperçu puis retour : l'aperçu reprend ; "
        "pendant un aperçu, la tuile Lampe des réglages rapides est grisée ou refuse ; "
        "au retour, Caméras et lampe relit « Éteinte »",
        "Preview on each camera: the first time asks for the camera, back releases it; "
        "Home during the preview then return: the preview resumes; "
        "during a preview, the quick settings Flashlight tile is greyed out or refuses; "
        "on return, Cameras and torch reads « Éteinte » again",
    ),
    (
        "Caméras et lampe ouvert › « Ouvrir la lampe » › Retour › « Ouvrir la lampe », puis éteindre la lampe "
        "depuis les réglages rapides : la page suit, sans « … » figé",
        "Cameras and torch open › « Open the torch » › Back › « Open the torch », then turn the torch off "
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
        "écouteurs branchés avec Son et micros ouvert : une ligne de périphérique apparaît sans quitter la page",
        "earphones plugged with Sound and microphones open: a device row appears without leaving the page",
    ),
    (
        "Lampe épinglée en favori : elle s'ouvre depuis Favoris",
        "Flashlight pinned as a favourite: it opens from Favourites",
    ),
    (
        "Puce et mémoire › Puce : la puce, les groupes de cœurs et leurs fréquences correspondent à la fiche "
        "de la puce ; Mémoire vive : la mémoire installée à celle du téléphone",
        "Chip and memory › Chip: the chip, the core groups and their frequencies match the chip's sheet; "
        "Memory: the installed memory matches the phone's",
    ),
    (
        "Écran › Caractéristiques : la résolution et les fréquences correspondent à la fiche du téléphone, la "
        "diagonale calculée est proche de celle annoncée",
        "Display › Specifications: the resolution and the refresh rates match the phone's sheet, the computed "
        "diagonal is close to the advertised one",
    ),
    (
        "Écran › Réglages, accès « Modifier les paramètres système » refusé : curseur et case désactivés avec la "
        "raison ; « Autoriser la modification » ouvre le réglage de l'appli, l'autoriser puis revenir : le curseur "
        "s'active sans quitter la page",
        "Display › Settings, « Modify system settings » not allowed: slider and box disabled with the reason; "
        "« Autoriser la modification » opens the app's setting, allow it then return: the slider turns on without "
        "leaving the page",
    ),
    (
        "Écran › Réglages : le curseur change la luminosité de l'écran pendant qu'on le glisse ; en luminosité "
        "automatique, le déplacer décoche la case ; la case suit la luminosité automatique ; TalkBack lit le "
        "curseur en %",
        "Display › Settings: the slider changes the screen brightness while dragged; under adaptive brightness, "
        "moving it unticks the box; the box follows adaptive brightness; TalkBack reads the slider in %",
    ),
    (
        "Écran › Réglages ouvert : la luminosité changée depuis les réglages rapides d'Android déplace le curseur ; "
        "la main sur le capteur de lumière fait baisser « Lumière ambiante » ; le thème sombre basculé se lit "
        "au retour",
        "Display › Settings open: the brightness changed from Android quick settings moves the slider; a hand on "
        "the light sensor lowers « Lumière ambiante »; the dark theme toggled reads on return",
    ),
    (
        "Son et micros › Réglages du son : le curseur « Musique et médias » change le volume sans afficher le "
        "panneau de volume d'Android ; les touches de volume déplacent le curseur de leur flux ; TalkBack lit "
        "« N sur M » ; un flux coupé se lit « coupé »",
        "Sound › Sound settings: the « Musique et médias » slider changes the volume without Android's volume "
        "panel; the volume keys move their stream's slider; TalkBack reads « N sur M »; a muted stream reads "
        "« coupé »",
    ),
    (
        "Son et micros › Réglages du son, accès « Ne pas déranger » non accordé : « Silencieux » est refusé "
        "avec un message ; « Autoriser l'accès Ne pas déranger » ouvre la liste de cet accès, l'accorder puis "
        "revenir : « Silencieux » passe et la ligne « Ne pas déranger » suit les réglages rapides",
        "Sound › Sound settings, « Do Not Disturb » access not granted: « Silencieux » is refused with a "
        "message; « Autoriser l'accès Ne pas déranger » opens that access list, grant it then return: "
        "« Silencieux » applies and the « Ne pas déranger » line follows the quick settings",
    ),
    (
        "Son et micros › Réglages du son : « Couper le micro » coupé, un enregistrement (Notes › micro) "
        "n'entend rien ; la case décochée, il entend de nouveau, ou un message dit qu'Android n'a pas "
        "changé l'état du micro",
        "Sound › Sound settings: « Couper le micro » ticked, a recording (Notes › microphone) hears nothing; "
        "unticked, it hears again, or a message says Android did not change the microphone state",
    ),
    (
        "Son et micros › Micros : « Tester » demande l'accès au micro la première fois ; parler fait monter la "
        "barre et le texte « N dB · crête N dB », TalkBack lit le niveau ; « Arrêter le test » l'arrête et le "
        "voyant de micro d'Android s'éteint",
        "Sound › Microphones: « Tester » asks for microphone access the first time; speaking raises the bar and "
        "the « N dB · crête N dB » text, TalkBack reads the level; « Arrêter le test » stops it and Android's "
        "microphone indicator goes off",
    ),
    (
        "Son et micros › Micros, deux micros ou plus : couvrir du doigt le micro testé fait baisser son niveau, "
        "pas celui d'un autre ; la place de chaque carte (bas, haut, dos…) correspond au téléphone, ou la note "
        "dit qu'Android enregistre depuis un autre micro",
        "Sound › Microphones, two microphones or more: covering the tested microphone with a finger lowers its "
        "level, not another's; each card's place (bottom, top, back…) matches the phone, or the note says "
        "Android records from another microphone",
    ),
    (
        "Son et micros › Micros : un test en cours s'arrête en repliant la section, en quittant la page ou "
        "l'appli ; l'accès refusé laisse un message, refusé deux fois il renvoie aux réglages d'Android",
        "Sound › Microphones: a running test stops when the section folds, the page or the app is left; "
        "access refused leaves a message, refused twice it points to Android's settings",
    ),
    (
        "Boutons et vibreur › Test des boutons : « Démarrer le test », puis Volume + et Volume − allument leur "
        "case (« appuyé ✓ · 1 fois ») et le volume change quand même ; maintenir une touche lit « maintenu "
        "enfoncé » sans compter de nouveaux appuis ; TalkBack lit la ligne du dernier appui",
        "Buttons and vibrator › Button test: « Démarrer le test », then Volume + and Volume − light their tile "
        "(« appuyé ✓ · 1 fois ») and the volume still changes; holding a key reads « maintenu enfoncé » "
        "without counting more presses; TalkBack reads the last press line",
    ),
    (
        "Boutons et vibreur › Test des boutons : Marche éteint l'écran, Marche le rallume, au retour la case "
        "Marche compte 2 ; Retour pendant le test compte sans quitter la page, et revient en arrière une "
        "fois le test arrêté",
        "Buttons and vibrator › Button test: Power turns the screen off, Power turns it on, back in the app "
        "the Power tile counts 2; Back during the test counts without leaving the page, and goes back once "
        "the test is stopped",
    ),
    (
        "Boutons et vibreur › Test des boutons : le bouton d'écouteurs filaires, et un bouton propre au "
        "fabricant s'il y en a un, ajoutent leur case ; le test s'arrête en repliant la section ou en "
        "quittant la page",
        "Buttons and vibrator › Button test: the button of wired earphones, and a maker's own button if "
        "there is one, add their tile; the test stops when the section folds or the page is left",
    ),
    (
        "Batterie et charge › Batterie : la capacité nominale correspond à la fiche du fabricant ou se lit « Non "
        "renseignée par le fabricant » ; « Relire » après une charge met à jour la capacité estimée",
        "Battery and charging › Battery: the design capacity matches the maker's sheet or reads « Non renseignée par "
        "le fabricant »; « Relire » after charging updates the estimated capacity",
    ),
    (
        "Installer un système libre : l'état du chargeur d'amorçage correspond à l'écran du chargeur ou "
        "à « fastboot getvar unlocked »",
        "Install a free system: the bootloader state matches the bootloader screen or « fastboot getvar unlocked »",
    ),
    (
        "Installer un système libre : « Ouvrir les options pour les développeurs » ouvre les réglages ; "
        "« Déverrouillage OEM » basculé puis remis comme avant : au retour, la ligne suit chaque fois",
        "Install a free system: « Ouvrir les options pour les développeurs » opens the settings; "
        "« Déverrouillage OEM » toggled then set back: on return, the line follows each time",
    ),
    (
        "les deux guides : chaque lien ouvre le navigateur du système, pas l'appli ; « Copier » met la "
        "commande dans le presse-papiers et la ligne d'état l'annonce",
        "both guides: each link opens the system browser, not the app; « Copier » puts the command on "
        "the clipboard and the status line says so",
    ),
    (
        "Guide de réparation : chaque « Vérifier › » ouvre la page qu'il nomme, Ressources défilée "
        "jusqu'à la carte ou la ligne vérifiée, encadrée un instant ; TalkBack la lit",
        "Repair guide: each « Vérifier › » opens the page it names, Ressources scrolled to the checked "
        "card or line, outlined a moment; TalkBack reads it",
    ),
    (
        "les deux guides avec TalkBack : les avertissements se lisent « Attention : … », les liens disent "
        "qu'ils ouvrent le navigateur",
        "both guides with TalkBack: the warnings read « Attention : … », the links say they open the browser",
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


def _texts(nodes: list[Node]) -> list[str]:
    """The non-empty texts of the dump, stripped, in its order."""
    return [n.text.strip() for n in nodes if n.text.strip()]


def card_states(nodes: list[Node]) -> dict[str, str]:
    """The state of each card of CARDS, by its check key.

    Each title is looked for after the « Puce et mémoire » section title
    and after the previous card's title, so a text of the page above it
    (« Système ») is never taken for a card. The text right after the
    title gives the state: the card's first row label "read", « … »
    "reading", « Non disponible » "unavailable", anything else
    "unexpected"; a title not found is "absent", every card when the
    section title is.
    """
    texts = _texts(nodes)
    if CHIP_SECTION not in texts:
        return {key: "absent" for key, _, _ in CARDS}
    pos = texts.index(CHIP_SECTION) + 1
    states = {}
    for key, title, first in CARDS:
        try:
            at = texts.index(title, pos)
        except ValueError:
            states[key] = "absent"
            continue
        after = texts[at + 1] if at + 1 < len(texts) else ""
        states[key] = {first: "read", READING: "reading", UNAVAILABLE: "unavailable"}.get(after, "unexpected")
        pos = at + 1
    return states


def memory_note(nodes: list[Node]) -> tuple[str, str] | None:
    """(chip, RAM types) of the memory card's note (MEMORY_NOTE_RE), None when the card shows none."""
    for text in _texts(nodes):
        m = MEMORY_NOTE_RE.match(text)
        if m:
            return m.group(1), m.group(2)
    return None


def value_after(nodes: list[Node], label: str) -> str | None:
    """The first non-empty text after the first node reading label, None when there is no such node or text."""
    texts = _texts(nodes)
    if label not in texts:
        return None
    at = texts.index(label)
    return texts[at + 1] if at + 1 < len(texts) else None


def screen_reading(nodes: list[Node]) -> dict[str, str | None]:
    """What the « Réglages » card of « Écran » shows: brightness, timeout, light and write access.

    brightness is the « N % » among the two texts after the « Luminosité »
    label (None without the slider, whose row then reads « Non
    disponible »), timeout the text after « Mise en veille », light
    the first text matching LIGHT_RE (None without one) and write "yes" or
    "no" by the absence or presence of « Autoriser la modification ».
    Raises UiError when the card's title or its timeout line is absent.
    """
    texts = _texts(nodes)
    if SCREEN_TITLE not in texts:
        raise UiError(tr(f"carte « {SCREEN_TITLE} » introuvable", f"the « {SCREEN_TITLE} » card not found"))
    timeout = value_after(nodes, TIMEOUT_LABEL)
    if timeout is None:
        raise UiError(tr(f"ligne « {TIMEOUT_LABEL} » introuvable", f"the « {TIMEOUT_LABEL} » line not found"))
    brightness = None
    if BRIGHTNESS_LABEL in texts:
        # The slider may read as a text of its own before the value: two texts are looked at
        at = texts.index(BRIGHTNESS_LABEL) + 1
        brightness = next((t for t in texts[at : at + 2] if BRIGHTNESS_RE.match(t)), None)
    light = next((t for t in texts if LIGHT_RE.match(t)), None)
    return {
        "brightness": brightness,
        "timeout": timeout,
        "light": light,
        "write": "no" if ALLOW_WRITE in texts else "yes",
    }


def screen_answered(nodes: list[Node]) -> bool:
    """Whether the « Réglages » card is read: its « Mise en veille » line holds a TIMEOUT_RE value."""
    value = value_after(nodes, TIMEOUT_LABEL)
    return find_all(nodes, text=SCREEN_TITLE) != [] and value is not None and bool(TIMEOUT_RE.match(value))


def sound_answered(nodes: list[Node]) -> bool:
    """Whether the « Réglages du son » card is read: its « Ne pas déranger » line holds a DND_RE value."""
    value = value_after(nodes, DND_LABEL)
    return find_all(nodes, text=SOUND_TITLE) != [] and value is not None and bool(DND_RE.match(value))


def sound_reading(nodes: list[Node]) -> dict[str, str | None]:
    """What the « Réglages du son » card shows: Do Not Disturb, ringer mode, music volume, microphone.

    dnd is the text after « Ne pas déranger »; ringer the first text after
    the card title that names a RINGER_MODES option (None without the
    select); music the first VOLUME_RE text among the two after « Musique
    et médias » (None when its row reads « Non disponible »); mic "muted" or "live" from the
    checkable node that holds « Couper le micro » or comes last before it
    (None when the dump shows no such node). Raises UiError when the card's
    title or its « Ne pas déranger » line is absent.
    """
    texts = _texts(nodes)
    if SOUND_TITLE not in texts:
        raise UiError(tr(f"carte « {SOUND_TITLE} » introuvable", f"the « {SOUND_TITLE} » card not found"))
    dnd = value_after(nodes, DND_LABEL)
    if dnd is None:
        raise UiError(tr(f"ligne « {DND_LABEL} » introuvable", f"the « {DND_LABEL} » line not found"))
    after_title = texts[texts.index(SOUND_TITLE) + 1 :]
    ringer = next((t for t in after_title[:4] if t in RINGER_MODES), None)
    music = None
    if MUSIC_LABEL in texts:
        at = texts.index(MUSIC_LABEL) + 1
        # The slider may read as a text of its own before the output: two texts are looked at
        music = next((t for t in texts[at : at + 2] if VOLUME_RE.match(t)), None)
    mic = None
    labels = find_all(nodes, text=MIC_LABEL)
    if labels:
        label = labels[0]
        box = label if label.checkable else next(
            (n for n in reversed(nodes) if n.checkable and n.index < label.index), None
        )
        if box is not None:
            mic = "muted" if box.checked else "live"
    return {"dnd": dnd, "ringer": ringer, "music": music, "mic": mic}


def mics_answered(nodes: list[Node]) -> bool:
    """Whether the « Micros » heading card is read: « Micros (N) », or « Micros » then « Non disponible »."""
    texts = _texts(nodes)
    if any(MICS_HEADING_RE.match(t) for t in texts):
        return True
    return value_after(nodes, MICS_TITLE) == UNAVAILABLE


def mics_reading(nodes: list[Node]) -> dict[str, object]:
    """What the « Micros » cards show: the count of the heading, the place of each card title in the dump.

    places lists the place of each « Micro N · place » title, in the
    dump's order (a card scrolled out of the dump is not in it). Raises
    UiError when the list reads « Non disponible » or the heading is absent.
    """
    texts = _texts(nodes)
    if value_after(nodes, MICS_TITLE) == UNAVAILABLE:
        raise UiError(tr("la liste des micros se lit « Non disponible »", "the microphone list reads « Non disponible »"))
    count = next((int(m.group(1)) for m in map(MICS_HEADING_RE.match, texts) if m), None)
    if count is None:
        raise UiError(tr("titre « Micros (N) » introuvable", "the « Micros (N) » title not found"))
    places = [m.group(2) for m in map(MIC_TITLE_RE.match, texts) if m]
    return {"count": count, "places": places}


def buttons_answered(nodes: list[Node]) -> bool:
    """Whether the « Boutons du téléphone » card is read: « Touches détectées » holds a value, or the card
    reads « Non disponible »."""
    if value_after(nodes, BUTTONS_TITLE) == UNAVAILABLE:
        return True
    value = value_after(nodes, KEYS_LABEL)
    return value is not None and value != READING


def buttons_keys(nodes: list[Node]) -> str:
    """The « Touches détectées » line of the « Boutons du téléphone » card.

    Raises UiError when the card reads « Non disponible » or the line is absent.
    """
    if value_after(nodes, BUTTONS_TITLE) == UNAVAILABLE:
        raise UiError(tr("la carte des boutons se lit « Non disponible »", "the buttons card reads « Non disponible »"))
    keys = value_after(nodes, KEYS_LABEL)
    if keys is None:
        raise UiError(tr(f"ligne « {KEYS_LABEL} » introuvable", f"the « {KEYS_LABEL} » line not found"))
    return keys


def button_tiles(nodes: list[Node]) -> list[str]:
    """The names of the test's tiles not pressed: the text right before each « pas encore appuyé », in the
    dump's order (a tile scrolled out of the dump is not in it)."""
    texts = _texts(nodes)
    return [texts[i - 1] for i, text in enumerate(texts) if text == KEY_IDLE and i > 0]


def tile_state(nodes: list[Node], name: str) -> str | None:
    """The state of the test's tile named name: the text right after it, None when no node reads name.

    The name alone, as a whole text, is the tile's: the « Touches
    détectées » line and the last press line hold it within longer texts.
    """
    texts = _texts(nodes)
    if name not in texts:
        return None
    at = texts.index(name)
    return texts[at + 1] if at + 1 < len(texts) else None


def keys_seen(nodes: list[Node]) -> bool:
    """Whether the Volume + and Volume − tiles both read « appuyé ✓ · N fois »."""
    return all(KEY_SEEN_RE.match(tile_state(nodes, name) or "") for name in (VOLUME_UP, VOLUME_DOWN))


def slider_state(nodes: list[Node], rid: str) -> str | None:
    """ "enabled" or "disabled" for the slider whose id is rid, None when the dump shows no slider of that id."""
    for n in find_all(nodes, resource_id=rid, class_name=SLIDER_CLASS):
        return "enabled" if n.enabled else "disabled"
    return None


def _after(nodes: list[Node], node: Node, pattern: re.Pattern[str]) -> str | None:
    """The first text after node, in the dump's order, that matches pattern; None when none does."""
    return next(
        (n.text.strip() for n in nodes if n.index > node.index and pattern.match(n.text.strip())),
        None,
    )


def brightness_slider(nodes: list[Node]) -> str:
    """The state of the « Luminosité » slider: "enabled", "disabled", or "unread" when its row reads « Non disponible ».

    The slider is disabled exactly while « Autoriser la modification »
    shows. Raises UiError when neither the slider nor that row is in the
    dump, or when the slider's state and the button disagree.
    """
    state = slider_state(nodes, BRIGHTNESS_ID)
    if state is None:
        if value_after(nodes, BRIGHTNESS_LABEL) == UNAVAILABLE:
            return "unread"
        raise UiError(tr("curseur « Luminosité » introuvable", "the « Luminosité » slider not found"))
    asks = bool(find_all(nodes, text=ALLOW_WRITE))
    if (state == "disabled") != asks:
        raise UiError(
            tr(
                f"curseur de luminosité {state} alors que « {ALLOW_WRITE} » est "
                f"{'affiché' if asks else 'absent'}",
                f"brightness slider {state} while « {ALLOW_WRITE} » is {'shown' if asks else 'absent'}",
            )
        )
    return state


def volume_slider(nodes: list[Node]) -> tuple[str, str | None]:
    """(state, value) of the « Musique et médias » slider: its state as brightness_slider's, its « N / M ».

    The state is "unread", and the value None, when its row reads « Non
    disponible ». The slider is disabled exactly while the fixed volume
    note shows. Raises UiError when neither the slider nor that row is in
    the dump, when the slider has no « N / M » after it, or when its state
    and the note disagree.
    """
    state = slider_state(nodes, MUSIC_ID)
    if state is None:
        if value_after(nodes, MUSIC_LABEL) == UNAVAILABLE:
            return "unread", None
        raise UiError(tr(f"curseur « {MUSIC_LABEL} » introuvable", f"the « {MUSIC_LABEL} » slider not found"))
    slider = find_all(nodes, resource_id=MUSIC_ID, class_name=SLIDER_CLASS)[0]
    value = _after(nodes, slider, VOLUME_RE)
    if value is None:
        raise UiError(tr(f"aucun volume lu après « {MUSIC_LABEL} »", f"no volume read after « {MUSIC_LABEL} »"))
    fixed = bool(find_all(nodes, resource_id=VOLUME_FIXED_ID))
    if (state == "disabled") != fixed:
        is_fr = "est" if fixed else "n'est pas"
        is_en = "is" if fixed else "is not"
        raise UiError(
            tr(
                f"curseur « {MUSIC_LABEL} » {state} alors que le volume {is_fr} fixe",
                f"the « {MUSIC_LABEL} » slider {state} while the volume {is_en} fixed",
            )
        )
    return state, value


def stream_volumes(nodes: list[Node]) -> dict[str, tuple[int, int]]:
    """The (value, max) each volume slider of « Réglages du son » shows, by stream (STREAM_ID_RE).

    The value is the « N / M » right after the slider; a stream whose
    slider is absent, or has no such value, is left out.
    """
    volumes: dict[str, tuple[int, int]] = {}
    for n in nodes:
        m = STREAM_ID_RE.match(n.resource_id.split(":id/")[-1])
        if m is None or m.group(1) in volumes:
            continue
        value = _after(nodes, n, VOLUME_RE)
        if value is not None:
            now, top = re.findall(r"\d+", value)
            volumes[m.group(1)] = (int(now), int(top))
    return volumes


def key_order(volumes: dict[str, tuple[int, int]]) -> tuple[int, int]:
    """The two volume key codes in the order to send them, so that the stream they move ends where it began.

    Up then down, unless a stream sits at its maximum and none at 0: up
    would move nothing there and down would then lower it for good. The
    stream the keys move is Android's choice; when streams sit at both
    ends, no order is safe for all and up comes first.
    """
    at_max = any(now == top and top > 0 for now, top in volumes.values())
    at_zero = any(now == 0 for now, _ in volumes.values())
    if at_max and not at_zero:
        return KEYCODE_VOLUME_DOWN, KEYCODE_VOLUME_UP
    return KEYCODE_VOLUME_UP, KEYCODE_VOLUME_DOWN


def changed_volumes(
    before: dict[str, tuple[int, int]], after: dict[str, tuple[int, int]]
) -> dict[str, tuple[int, int]]:
    """{stream: (value before, value after)} for each stream read both times whose value differs."""
    return {
        key: (before[key][0], after[key][0])
        for key in before
        if key in after and before[key][0] != after[key][0]
    }


def record_audio_granted(package_dump: str) -> bool:
    """Whether ``dumpsys package`` shows RECORD_AUDIO granted; False when it is not listed."""
    m = RECORD_AUDIO_RE.search(package_dump)
    return m is not None and m.group(1) == "true"


def first_mic_test(nodes: list[Node]) -> bool:
    """Whether the dump's first « Tester » belongs to a microphone card, after the « Micros (N) » heading.

    The vibrator's « Tester », in « Boutons et vibreur », reads the same:
    the first one must come before that section's fold button, so that a
    tap on the first « Tester » shown can only reach a microphone.
    """
    tests = find_all(nodes, regex=MIC_TEST_RE)
    headings = find_all(nodes, regex=MICS_HEADING_RE)
    if not tests or not headings or tests[0].index < headings[0].index:
        return False
    heads = find_all(nodes, resource_id=BUTTONS_HEAD_ID)
    return not heads or tests[0].index < heads[0].index


def mic_running(nodes: list[Node]) -> bool:
    """Whether a microphone test runs: its « Niveau du micro » meter and « Arrêter le test » show."""
    return bool(find_all(nodes, contains=MIC_LEVEL)) and bool(find_all(nodes, regex=TEST_STOP_RE))


def mic_failure(nodes: list[Node]) -> str | None:
    """The failure line of a microphone test the dump shows (MIC_FAILURES), None without one."""
    return next((t for t in _texts(nodes) if t in MIC_FAILURES), None)


def ifixit_kind(nodes: list[Node]) -> str:
    """ "model" when the iFixit button searches the phone's model, "home" when it opens iFixit's home page.

    The button is read by its text or its aria-label. Raises UiError when
    the dump shows neither.
    """
    if find_all(nodes, regex=IFIXIT_MODEL_RE):
        return "model"
    if find_all(nodes, regex=IFIXIT_HOME_RE):
        return "home"
    raise UiError(tr("bouton iFixit introuvable", "iFixit button not found"))


def boot_lock(nodes: list[Node]) -> str:
    """The bootloader state the free system guide shows, as LOCK_STATES names it.

    The value is the first text after the « État du chargeur d'amorçage »
    label. Raises UiError when the label is absent or its value matches
    none of LOCK_STATES.
    """
    value = value_after(nodes, LOCK_LABEL)
    if value is None:
        raise UiError(tr(f"ligne « {LOCK_LABEL} » introuvable", f"the « {LOCK_LABEL} » line not found"))
    for pattern, state in LOCK_STATES:
        if pattern.match(value):
            return state
    raise UiError(tr(f"état du chargeur illisible : {value!r}", f"unreadable bootloader state: {value!r}"))


def wholly_on_page(node: Node, top: int, bottom: int) -> bool:
    """Whether node has an area on screen and lies wholly between the page's top edge top and bottom."""
    return node.visible and node.bounds[1] >= top and node.bounds[3] <= bottom


def vibrator_shown(nodes: list[Node], bottom: int) -> bool:
    """Whether the dump is Ressources with the « Vibreur » card title wholly on the page.

    The repair guide shows a « Vibreur » heading too: a dump that still
    lists the guide's « Diagnostiquer avant d'ouvrir » is never taken for
    Ressources. The page runs from page_top to bottom, the top of the
    bottom navigation (safe_bottom).
    """
    if find_all(nodes, text=REPAIR_DIAG):
        return False
    top = app.page_top(nodes)
    return any(wholly_on_page(n, top, bottom) for n in find_all(nodes, text=VIBRATOR_TITLE))


def vibrator_check_shown(nodes: list[Node], bottom: int) -> bool:
    """Whether the dump is the repair guide with the vibrator's « Vérifier › » wholly on the page.

    Only the guide lists « Diagnostiquer avant d'ouvrir » and that button;
    the page runs from page_top to bottom, as in vibrator_shown.
    """
    if not find_all(nodes, text=REPAIR_DIAG):
        return False
    top = app.page_top(nodes)
    return any(wholly_on_page(n, top, bottom) for n in find_all(nodes, regex=CHECK_VIBRATOR_RE))


def _dump_until(d, ready, what: tuple[str, str], timeout: float = READ_WAIT) -> list[Node]:
    """Dumps until ready(nodes) holds and returns that dump; UiTimeout naming what after timeout seconds."""
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        if ready(nodes):
            return nodes
        if time.monotonic() > deadline:
            raise UiTimeout(tr(f"{what[0]} après {timeout:.0f}s", f"{what[1]} after {timeout:.0f}s"))
        time.sleep(0.5)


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


def open_cameras(d) -> list[Node]:
    """Opens Options › Ressources système with « Caméras et lampe » unfolded; returns the page's dump.

    The section is folded when its « Caméras » card title is absent from
    the dump: the title shows as soon as the section is open, before any
    read answers.
    """
    return resources.open_section(d, "cameras", CAMERAS_TITLE, resources.open_resources(d))


def open_sheet(d) -> list[Node]:
    """Opens Options › Ressources système with the sections of SHEET_SECTIONS unfolded; returns the last dump."""
    nodes = resources.open_resources(d)
    for section, marker in SHEET_SECTIONS:
        nodes = resources.open_section(d, section, marker, nodes)
    return nodes


def check_hardware(ctx) -> None:
    """Asserts a camera card and the depth line of « Caméras et lampe », logs the camera ids.

    The cameras and the depth line are scrolled to, which also waits for
    the section's first read; the ids are those of both dumps, as the
    first camera may leave the screen on the way to the depth line.
    """
    d = ctx.device
    open_cameras(d)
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


def check_sheet(ctx) -> None:
    """Asserts the four cards of CARDS answered; logs the RAM types of the memory note, if any.

    Cards still reading « … » are read again for READ_WAIT seconds; the
    states are then judged on the last dump, so a card still reading
    fails as "reading" rather than as a timeout.
    """
    d = ctx.device
    nodes = open_sheet(d)
    deadline = time.monotonic() + READ_WAIT
    states = card_states(nodes)
    while "reading" in states.values() and time.monotonic() < deadline:
        time.sleep(0.5)
        nodes = d.dump()
        states = card_states(nodes)
    wrong = {key: state for key, state in states.items() if state != "read"}
    if wrong:
        raise UiError(tr(f"cartes de la fiche : {wrong}", f"device sheet cards: {wrong}"))
    note = memory_note(nodes)
    if note is None:
        ctx.log(tr("aucun type de mémoire nommé pour cette puce", "no memory type named for this chip"))
    else:
        ctx.log(tr(f"puce {note[0]} : {note[1]}", f"chip {note[0]}: {note[1]}"))


def check_screen(ctx) -> None:
    """Asserts the « Réglages » card of « Écran » answered; logs what it reads. Nothing is touched.

    The section is unfolded when its card title is absent, the page
    scrolled to the « Mise en veille » line, which is then waited for
    READ_WAIT seconds while it reads « … ».
    """
    d = ctx.device
    resources.open_section(d, "display", SCREEN_TITLE, resources.open_resources(d))
    d.scroll_to(text=TIMEOUT_LABEL)
    nodes = _dump_until(
        d,
        screen_answered,
        (f"la ligne « {TIMEOUT_LABEL} » ne se lit pas", f"the « {TIMEOUT_LABEL} » line does not read"),
    )
    seen = screen_reading(nodes)
    ctx.log(
        tr(
            f"luminosité {seen['brightness'] or '?'}, mise en veille {seen['timeout']}, "
            f"lumière {seen['light'] or '?'}, modification {'autorisée' if seen['write'] == 'yes' else 'non autorisée'}",
            f"brightness {seen['brightness'] or '?'}, timeout {seen['timeout']}, "
            f"light {seen['light'] or '?'}, write {'allowed' if seen['write'] == 'yes' else 'not allowed'}",
        )
    )


def check_sound(ctx) -> None:
    """Asserts the « Réglages du son » card of « Son et micros » answered; logs what it reads. Nothing is touched.

    The section is unfolded when its card title is absent, the page
    scrolled to the « Ne pas déranger » line, which is then waited for
    READ_WAIT seconds while it reads « … ».
    """
    d = ctx.device
    resources.open_section(d, "audio", SOUND_TITLE, resources.open_resources(d))
    d.scroll_to(text=DND_LABEL)
    nodes = _dump_until(
        d,
        sound_answered,
        (f"la ligne « {DND_LABEL} » ne se lit pas", f"the « {DND_LABEL} » line does not read"),
    )
    seen = sound_reading(nodes)
    mic_fr = {"muted": "coupé", "live": "actif"}.get(seen["mic"] or "", "?")
    mic_en = {"muted": "muted", "live": "live"}.get(seen["mic"] or "", "?")
    ctx.log(
        tr(
            f"ne pas déranger {seen['dnd']}, sonnerie {seen['ringer'] or '?'}, "
            f"musique {seen['music'] or '?'}, micro {mic_fr}",
            f"do not disturb {seen['dnd']}, ringer {seen['ringer'] or '?'}, "
            f"music {seen['music'] or '?'}, microphone {mic_en}",
        )
    )


def check_mics(ctx) -> None:
    """Asserts the « Micros » cards of « Son et micros » answered; logs the count and places. Nothing is touched.

    The section is unfolded when its first card title is absent, the page
    scrolled to the heading card, which is then waited for READ_WAIT
    seconds while it reads « Micros » alone.
    """
    d = ctx.device
    resources.open_section(d, "audio", SOUND_TITLE, resources.open_resources(d))
    d.scroll_to(regex=r"^Micros( \(\d+\))?$")
    nodes = _dump_until(
        d,
        mics_answered,
        ("la carte « Micros » ne se lit pas", "the « Micros » card does not read"),
    )
    seen = mics_reading(nodes)
    places = ", ".join(seen["places"]) or "?"
    ctx.log(tr(f"{seen['count']} micro(s) : {places}", f"{seen['count']} microphone(s): {places}"))


def check_buttons(ctx) -> None:
    """Asserts the « Boutons du téléphone » card answered; logs the keys and the tiles. Nothing is touched.

    The section is unfolded when the card title is absent, the page
    scrolled to that title, and the « Touches détectées » line waited for
    READ_WAIT seconds while it reads « … ». The page is then scrolled to
    the test grid, at most three swipes, for the tiles; tiles not reached
    log as « ? ».
    """
    d = ctx.device
    resources.open_section(d, "buttons", BUTTONS_TITLE, resources.open_resources(d))
    d.scroll_to(text=BUTTONS_TITLE)
    nodes = _dump_until(
        d,
        buttons_answered,
        (f"la ligne « {KEYS_LABEL} » ne se lit pas", f"the « {KEYS_LABEL} » line does not read"),
    )
    keys = buttons_keys(nodes)
    try:
        d.scroll_to(max_swipes=3, text=KEY_IDLE)
        tiles = ", ".join(button_tiles(d.dump())) or "?"
    except UiError:
        tiles = "?"
    ctx.log(tr(f"touches : {keys} ; cases : {tiles}", f"keys: {keys}; tiles: {tiles}"))


def check_brightness_slider(ctx) -> None:
    """Asserts the « Luminosité » slider of « Écran › Réglages » and its state; logs it. The slider is not moved.

    The card is opened and waited for as in check_screen.
    """
    d = ctx.device
    resources.open_section(d, "display", SCREEN_TITLE, resources.open_resources(d))
    d.scroll_to(text=TIMEOUT_LABEL)
    nodes = _dump_until(
        d,
        screen_answered,
        (f"la ligne « {TIMEOUT_LABEL} » ne se lit pas", f"the « {TIMEOUT_LABEL} » line does not read"),
    )
    state = brightness_slider(nodes)
    ctx.log(
        tr(
            {
                "enabled": "curseur de luminosité actif",
                "disabled": "curseur de luminosité désactivé, modification non autorisée",
                "unread": "luminosité non disponible, pas de curseur",
            }[state],
            {
                "enabled": "brightness slider enabled",
                "disabled": "brightness slider disabled, write not allowed",
                "unread": "brightness not available, no slider",
            }[state],
        )
    )


def check_volume_slider(ctx) -> None:
    """Asserts the « Musique et médias » slider of « Réglages du son », its value and state; logs them.

    The card is opened and waited for as in check_sound; the slider is not moved.
    """
    d = ctx.device
    resources.open_section(d, "audio", SOUND_TITLE, resources.open_resources(d))
    d.scroll_to(text=DND_LABEL)
    nodes = _dump_until(
        d,
        sound_answered,
        (f"la ligne « {DND_LABEL} » ne se lit pas", f"the « {DND_LABEL} » line does not read"),
    )
    state, value = volume_slider(nodes)
    if state == "unread":
        ctx.log(tr("volume de la musique non disponible, pas de curseur", "music volume not available, no slider"))
    else:
        fixed_fr = "" if state == "enabled" else ", désactivé : volume fixe"
        fixed_en = "" if state == "enabled" else ", disabled: fixed volume"
        ctx.log(tr(f"curseur de la musique à {value}{fixed_fr}", f"music slider at {value}{fixed_en}"))


def stop_test(d) -> None:
    """Taps « Arrêter le test » while the dump shows it, twice at most; waits READ_WAIT seconds for it to go.

    A first tap may land on a panel of Android's, such as the volume
    panel, and only close it: the button is then tapped again. Raises
    UiTimeout when it still shows after the second wait.
    """
    for attempt in range(2):
        nodes = d.dump()
        if not find_all(nodes, regex=TEST_STOP_RE):
            return
        app.tap_in_view(d, nodes=nodes, regex=TEST_STOP_RE)
        try:
            _dump_until(
                d,
                lambda n: not find_all(n, regex=TEST_STOP_RE),
                ("« Arrêter le test » ne s'en va pas", "« Arrêter le test » does not go"),
                timeout=READ_WAIT / 3 if attempt == 0 else READ_WAIT,
            )
            return
        except UiTimeout:
            if attempt == 1:
                raise


def check_mic_test(ctx) -> None:
    """Starts then stops the first microphone's test; asserts the meter comes and goes.

    Skipped when the microphone access is not granted (« Tester » would
    ask for it) or when no microphone is listed. A test left running by a
    failed step is stopped before the check ends.
    """
    d = ctx.device
    if not record_audio_granted(d.shell("dumpsys", "package", PACKAGE, timeout=60)):
        raise ScenarioSkipped(
            tr(
                "accès au micro non accordé : « Tester » le demanderait, rien n'est touché",
                "microphone access not granted: « Tester » would ask for it, nothing is touched",
            )
        )
    resources.open_section(d, "audio", SOUND_TITLE, resources.open_resources(d))
    d.scroll_to(regex=r"^Micros( \(\d+\))?$")
    nodes = _dump_until(
        d,
        mics_answered,
        ("la carte « Micros » ne se lit pas", "the « Micros » card does not read"),
    )
    if not mics_reading(nodes)["count"]:
        raise ScenarioSkipped(tr("aucun micro listé", "no microphone listed"))
    if not first_mic_test(nodes):
        raise UiError(tr("« Tester » du premier micro introuvable", "the first microphone's « Tester » not found"))
    app.tap_in_view(d, nodes=nodes, regex=MIC_TEST_RE)
    try:
        nodes = _dump_until(
            d,
            lambda n: mic_running(n) or mic_failure(n) is not None,
            ("le test du micro ne démarre pas", "the microphone test does not start"),
        )
        failure = mic_failure(nodes)
        if failure is not None:
            raise UiError(tr(f"le test du micro s'arrête : {failure}", f"the microphone test stops: {failure}"))
        time.sleep(MIC_LISTEN)
    except BaseException:
        with contextlib.suppress(UiError):
            stop_test(d)
        raise
    stop_test(d)
    _dump_until(
        d,
        lambda n: bool(find_all(n, regex=MIC_TEST_RE)) and not find_all(n, contains=MIC_LEVEL),
        ("le test du micro ne s'arrête pas", "the microphone test does not stop"),
    )
    ctx.log(tr("test du premier micro démarré puis arrêté", "first microphone's test started then stopped"))


def check_key_test(ctx) -> None:
    """Runs the button test with Volume + and Volume − sent by adb; asserts both tiles light, then stops it.

    « Son et micros » is unfolded too, for the volumes read before and
    after: key_order picks the order of the keys, and a volume that moved
    is logged. The volume panel the keys open is left VOLUME_PANEL_WAIT
    seconds to fade before « Arrêter le test ». A test left running by a
    failed step is stopped before the check ends, as Back would count
    rather than go back.
    """
    d = ctx.device
    nodes = resources.open_section(d, "audio", SOUND_TITLE, resources.open_resources(d))
    resources.open_section(d, "buttons", BUTTONS_TITLE, nodes)
    d.scroll_to(text=BUTTONS_TITLE)
    nodes = _dump_until(
        d,
        lambda n: buttons_answered(n) and (sound_answered(n) or value_after(n, SOUND_TITLE) == UNAVAILABLE),
        (f"la ligne « {KEYS_LABEL} » ne se lit pas", f"the « {KEYS_LABEL} » line does not read"),
    )
    buttons_keys(nodes)
    before = stream_volumes(nodes)
    first, second = key_order(before)
    app.tap_in_view(d, nodes=nodes, text=KEY_START)
    try:
        _dump_until(
            d,
            lambda n: bool(find_all(n, regex=TEST_STOP_RE)),
            ("le test des boutons ne démarre pas", "the button test does not start"),
        )
        d.keyevent(first)
        d.keyevent(second)
        nodes = _dump_until(
            d,
            keys_seen,
            (f"« {VOLUME_UP} » et « {VOLUME_DOWN} » ne s'allument pas",
             f"« {VOLUME_UP} » and « {VOLUME_DOWN} » do not light"),
        )
        tiles = {name: tile_state(nodes, name) for name in (VOLUME_UP, VOLUME_DOWN)}
        time.sleep(VOLUME_PANEL_WAIT)
    except BaseException:
        with contextlib.suppress(UiError):
            stop_test(d)
        raise
    stop_test(d)
    nodes = _dump_until(
        d,
        lambda n: bool(find_all(n, text=KEY_START)),
        (f"« {KEY_START} » ne revient pas", f"« {KEY_START} » does not come back"),
    )
    ctx.log(tr(f"cases : {tiles}", f"tiles: {tiles}"))
    for stream, (was, now) in changed_volumes(before, stream_volumes(nodes)).items():
        ctx.log(
            tr(
                f"volume {stream} passé de {was} à {now} : à remettre à la main",
                f"{stream} volume moved from {was} to {now}: to put back by hand",
            )
        )


def open_guide(d, title: str) -> None:
    """Opens the guide titled title from its Options row, from anywhere."""
    options.open_page(d, app.reset_to_home(d))
    options.open_row(d, title)


def open_repair_guide(d) -> list[Node]:
    """Opens « Guide de réparation » from Options; returns the guide's dump once its phone card is read.

    The phone card reads « … » until the chip answers, and the iFixit
    button names the model only then.
    """
    open_guide(d, REPAIR_TITLE)
    return _dump_until(
        d,
        lambda n: bool(find_all(n, text=REPAIR_DIAG)) and not find_all(n, text=READING),
        ("le guide de réparation ne s'affiche pas", "the repair guide does not show"),
    )


def check_repair_guide(ctx) -> None:
    """Opens « Guide de réparation » from Options; asserts its sections, logs the iFixit button's kind."""
    d = ctx.device
    nodes = open_repair_guide(d)
    missing = [text for text in (REPAIR_TITLE, PHONE_TITLE) if not find_all(nodes, text=text)]
    if missing:
        raise UiError(tr(f"absents du guide : {missing}", f"missing from the guide: {missing}"))
    kind = ifixit_kind(nodes)
    ctx.log(
        tr(
            "iFixit : recherche du modèle" if kind == "model" else "iFixit : page d'accueil (modèle inconnu)",
            "iFixit: model search" if kind == "model" else "iFixit: home page (model unknown)",
        )
    )


def check_text_size(ctx) -> None:
    """Taps the repair guide's text size button twice; asserts its label after each tap.

    « Agrandir le texte » becomes « Diminuer le texte », then « Agrandir le
    texte » again: the page ends at the size it opened with.
    """
    d = ctx.device
    nodes = open_repair_guide(d)
    app.tap_in_view(d, nodes=nodes, regex=LARGER_RE)
    d.wait_dump(timeout=10, regex=SMALLER_RE)
    app.tap_in_view(d, regex=SMALLER_RE)
    d.wait_dump(timeout=10, regex=LARGER_RE)


def check_jump(ctx) -> None:
    """Taps the vibrator's « Vérifier › » in the repair guide; asserts Ressources shows its card title unscrolled.

    No swipe is made after the tap: the « Vibreur » title must come on
    screen through the page's own scroll to the card, waited for READ_WAIT
    seconds as the scroll is smooth and the cards above may still be
    reading.
    """
    d = ctx.device
    nodes = open_repair_guide(d)
    app.tap_in_view(d, nodes=nodes, regex=CHECK_VIBRATOR_RE)
    _dump_until(
        d,
        lambda n: vibrator_shown(n, app.safe_bottom(d, n)),
        (f"la carte « {VIBRATOR_TITLE} » n'est pas à l'écran", f"the « {VIBRATOR_TITLE} » card is not on screen"),
    )


def check_back_to_check(ctx) -> None:
    """Taps the vibrator's « Vérifier › », then Back; asserts the guide shows that button again, unscrolled.

    Back lands on the guide's history entry, whose hash names the checked
    card: the guide jumps to it by itself, waited for READ_WAIT seconds as
    the phone card above it may still be reading.
    """
    d = ctx.device
    check_jump(ctx)
    d.back()
    _dump_until(
        d,
        lambda n: vibrator_check_shown(n, app.safe_bottom(d, n)),
        ("« Vérifier › » du vibreur n'est pas à l'écran au retour", "the vibrator's « Check › » is not on screen on return"),
    )


def check_free_os_guide(ctx) -> None:
    """Opens « Installer un système libre » from Options; logs the bootloader state and OEM unlock line."""
    d = ctx.device
    open_guide(d, FREE_OS_TITLE)
    nodes = _dump_until(
        d,
        lambda n: bool(find_all(n, text=LOCK_LABEL)),
        (f"« {LOCK_LABEL} » ne s'affiche pas", f"« {LOCK_LABEL} » does not show"),
    )
    if not find_all(nodes, text=FREE_OS_TITLE):
        raise UiError(tr(f"titre « {FREE_OS_TITLE} » absent", f"title « {FREE_OS_TITLE} » missing"))
    state = boot_lock(nodes)
    ctx.log(tr(f"chargeur d'amorçage : {state}", f"bootloader: {state}"))
    oem = value_after(nodes, OEM_LABEL)
    if oem is not None:
        ctx.log(tr(f"déverrouillage OEM : {oem}", f"OEM unlock: {oem}"))


def check_torch(ctx) -> None:
    """Opens Options › « Lampe » and logs the state its page reads; the switch is never touched."""
    d = ctx.device
    options.open_page(d, app.reset_to_home(d))
    options.open_row(d, TORCH_ROW)
    state = torch_state(d.wait_dump(timeout=15, regex=TORCH_STATE_RE))
    ctx.log(tr(f"état de la lampe : {state}", f"torch state: {state}"))


def run(ctx) -> None:
    ctx.check("materiel", lambda: check_hardware(ctx))
    ctx.check("fiche", lambda: check_sheet(ctx))
    ctx.check("ecran_reglages", lambda: check_screen(ctx))
    ctx.check("curseur_luminosite", lambda: check_brightness_slider(ctx))
    ctx.check("son_reglages", lambda: check_sound(ctx))
    ctx.check("curseur_volume", lambda: check_volume_slider(ctx))
    ctx.check("micros", lambda: check_mics(ctx))
    ctx.check("micro_test", lambda: check_mic_test(ctx))
    ctx.check("boutons", lambda: check_buttons(ctx))
    ctx.check("test_boutons", lambda: check_key_test(ctx))
    ctx.check("guide_reparation", lambda: check_repair_guide(ctx))
    ctx.check("guide_taille_texte", lambda: check_text_size(ctx))
    ctx.check("guide_verifier", lambda: check_jump(ctx))
    ctx.check("guide_retour", lambda: check_back_to_check(ctx))
    ctx.check("guide_systeme_libre", lambda: check_free_os_guide(ctx))
    ctx.check("lampe", lambda: check_torch(ctx))
    for item in MANUAL:
        ctx.manual(tr(*item))
