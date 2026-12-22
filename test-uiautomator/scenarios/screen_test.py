"""The « Test de l'écran » card of Options › Ressources système › Écran, its layers left by back.

Each check unfolds « Écran » when folded, scrolls to the card, opens one
test over the whole screen, then leaves it by Android's back key and reads
the result the card shows. No check leaves a layer open: each presses
back in its own ``finally`` while a layer's step is still read. Three
checks:

- ``pixels_morts``: « Pixels morts » shows « Couleur 1 sur 5 : noir… »,
  a touch in the middle of the screen « Couleur 2 sur 5 : blanc… », and
  back leaves the card reading « Arrêté à la couleur 2 sur 5. »;
- ``grille``: « Grille tactile » shows its step, and back leaves the card
  reading « N cases jamais touchées sur N : … », every cell untouched;
- ``multitouch``: « Multi-touch » shows its step, and back leaves the
  card reading « Jusqu'à 0 doigts à la fois. ».

Left to a person (MANUAL): dead pixels looked for on each colour, the
grid coloured with one finger, ten fingers counted, OLED ghosts, the bars
back after back, TalkBack reading each step, the screen's edges in
gesture navigation and the top row under a notch.
Writes: nothing.
"""

from __future__ import annotations

import re

from uia import app
from uia.errors import UiError
from uia.lang import tr
from uia.nodes import Node

from . import resources

NAME = "screen_test"
TITLE = (
    "Test de l'écran : pixels morts, grille et multi-touch, quittés par retour",
    "Screen test: dead pixels, grid and multi-touch, left by back",
)

DISPLAY_MARKER = "Caractéristiques"  # resources.hw.display: shown only while « Écran » is open
CARD_TITLE = "Test de l'écran"  # resources.screen_test.title
PIXELS_LABEL = "Pixels morts"  # resources.screen_test.test.pixels
GRID_LABEL = "Grille tactile"  # resources.screen_test.test.grid
TOUCH_LABEL = "Multi-touch"  # resources.screen_test.test.touch
#: resources.screen_test.pixels.step, filled by pixels_step().
PIXELS_STEP = "Couleur {n} sur {total} : {color}. Touchez pour la suivante, retour pour sortir."
COLOURS = ("noir", "blanc", "rouge", "vert", "bleu")  # resources.screen_test.color.*, in the shown order
#: resources.screen_test.pixels.stopped, filled with n and total.
PIXELS_STOPPED = "Arrêté à la couleur {n} sur {total}."
#: resources.screen_test.oled.step
OLED_STEP = "Gris uniforme : cherchez des images fantômes. Touchez ou retour pour sortir."
#: resources.screen_test.grid.step
GRID_STEP = (
    "Coloriez chaque case du doigt, en partant de l'intérieur de l'écran vers les bords. Retour pour finir."
)
#: resources.screen_test.touch.step
TOUCH_STEP = "Posez jusqu'à 10 doigts. Retour pour finir."
#: resources.screen_test.touch.max_other with 0: 0 is not 1, so the plural.
TOUCH_NONE = "Jusqu'à 0 doigts à la fois."
#: resources.screen_test.grid.untouched_one and _other: the count, then the total.
GRID_RE = re.compile(r"^(\d+) cases? jamais touchées? sur (\d+) : ")
#: resources.screen_test.pixels.step, any colour: the dead-pixel layer is open.
PIXELS_RE = re.compile(r"^Couleur \d+ sur \d+ : ")
#: resources.screen_test.touch.count_one and _other: the multi-touch layer counts the fingers.
COUNT_RE = re.compile(r"^\d+ doigts?$")

MANUAL = (
    (
        "Pixels morts : sur chacune des cinq couleurs, aucun point ne reste d'une autre couleur ; le "
        "dernier toucher rend la carte",
        "Dead pixels: on each of the five colours, no dot stays another colour; the last touch gives the "
        "card back",
    ),
    (
        "Grille tactile : coloriée d'un seul doigt, elle se ferme d'elle-même et la carte dit que toutes "
        "les cases ont répondu ; une case laissée blanche est nommée par sa ligne et sa colonne",
        "Touch grid: coloured with one finger, it closes by itself and the card says every cell "
        "responded; a cell left white is named by its row and column",
    ),
    (
        "Multi-touch : dix doigts posés sont numérotés de 1 à 10, un onzième n'apparaît pas, et la carte "
        "garde le plus grand nombre",
        "Multi-touch: ten fingers down are numbered 1 to 10, an eleventh does not show, and the card keeps "
        "the highest count",
    ),
    (
        "Marquage OLED : sur le gris uniforme, aucune image fantôme (barre d'état, clavier) ne se devine",
        "OLED burn-in: on the uniform grey, no ghost image (status bar, keyboard) shows through",
    ),
    (
        "Navigation à trois boutons : après retour, les barres d'état et de navigation reviennent, et la "
        "luminosité redevient celle du système",
        "Three-button navigation: after back, the status and navigation bars come back, and the "
        "brightness is the system's again",
    ),
    (
        "TalkBack : chaque étape est lue à l'ouverture et à chaque couleur, chaque bouton porte le nom de "
        "son test",
        "TalkBack: each step is read at the opening and at each colour, each button carries its test's "
        "name",
    ),
    (
        "Navigation par gestes : les cases des bords gauche et droit se colorient par des traits commencés "
        "à l'intérieur de l'écran ; un trait commencé sur le bord peut finir la grille, avec son résultat",
        "Gesture navigation: the cells along the left and right edges are coloured by strokes started "
        "inside the screen; a stroke started on the edge may finish the grid, with its result",
    ),
    (
        "Téléphone à encoche : la rangée du haut se trouve sous l'encoche et peut être coloriée",
        "Phone with a notch: the top row lies below the notch and can be coloured",
    ),
)


def pixels_step(n: int, total: int = len(COLOURS)) -> str:
    """The dead-pixel layer's step for colour n (1-based) of total."""
    return PIXELS_STEP.format(n=n, total=total, color=COLOURS[n - 1])


def layer_open(nodes: list[Node]) -> bool:
    """Whether the dump reads a layer's step: a colour, the grey, the grid, the fingers or their count."""
    for n in nodes:
        for label in (n.text, n.content_desc):
            if PIXELS_RE.match(label) or COUNT_RE.match(label) or label in (OLED_STEP, GRID_STEP, TOUCH_STEP):
                return True
    return False


def grid_result(nodes: list[Node]) -> tuple[int, int] | None:
    """The grid result the card reads, (untouched, total); None when none shows."""
    for n in nodes:
        m = GRID_RE.match(n.text)
        if m:
            return int(m.group(1)), int(m.group(2))
    return None


def open_test(d, label: str) -> None:
    """Opens Ressources système, unfolds « Écran » when folded, scrolls to the card and taps label."""
    resources.open_section(d, "display", DISPLAY_MARKER, resources.open_resources(d))
    d.scroll_to(text=CARD_TITLE)
    app.tap_in_view(d, text=label)


def leave_layer(d) -> None:
    """Presses back while a layer's step is still read, so no check leaves the screen full."""
    if layer_open(d.dump()):
        d.back()


def check_pixels(ctx) -> None:
    """Asserts the first two colours, then the card's « stopped at the second » after back."""
    d = ctx.device
    try:
        open_test(d, PIXELS_LABEL)
        d.wait_dump(timeout=10, contains=pixels_step(1))
        width, height = d.screen_size()
        d.tap((width // 2, height // 2))
        d.wait_dump(timeout=10, contains=pixels_step(2))
        d.back()
        stopped = PIXELS_STOPPED.format(n=2, total=len(COLOURS))
        d.wait_dump(timeout=10, text=stopped)
        ctx.log(tr(f"carte : {stopped}", f"card: {stopped}"))
    finally:
        leave_layer(d)


def check_grid(ctx) -> None:
    """Asserts the grid's step, then a card result where every cell is untouched after back."""
    d = ctx.device
    try:
        open_test(d, GRID_LABEL)
        d.wait_dump(timeout=10, contains=GRID_STEP)
        d.back()
        found = grid_result(d.wait_dump(timeout=10, regex=GRID_RE))
        if found is None or found[0] != found[1]:
            raise UiError(
                tr(f"grille : {found} au lieu de toutes les cases", f"grid: {found} instead of every cell")
            )
        ctx.log(tr(f"grille : {found[1]} cases, aucune touchée", f"grid: {found[1]} cells, none touched"))
    finally:
        leave_layer(d)


def check_touch(ctx) -> None:
    """Asserts the multi-touch step, then « Jusqu'à 0 doigts à la fois. » after back."""
    d = ctx.device
    try:
        open_test(d, TOUCH_LABEL)
        d.wait_dump(timeout=10, contains=TOUCH_STEP)
        d.back()
        d.wait_dump(timeout=10, text=TOUCH_NONE)
    finally:
        leave_layer(d)


def run(ctx) -> None:
    ctx.check("pixels_morts", lambda: check_pixels(ctx))
    ctx.check("grille", lambda: check_grid(ctx))
    ctx.check("multitouch", lambda: check_touch(ctx))
    for item in MANUAL:
        ctx.manual(tr(*item))
