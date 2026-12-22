"""The « Test des haut-parleurs » card of Options › Ressources système › Son et micros.

The scenario reads the card and touches nothing in it: a test button
would play a sound, and « Boucle micro » would ask for the microphone and
record. One check:

- ``carte_haut_parleurs``: with « Son et micros » unfolded, the page
  scrolled to the card, its title, the reminder to turn the volume down
  and the buttons « Gauche », « Droite », « Les deux », « Balayage
  100 Hz → 10 kHz » and « Boucle micro » are shown; whether the phone
  lists a call earpiece, hence shows « Écouteur d'appel », is logged and
  never required.

Left to a person (MANUAL): every sound heard on the side it names, the
earpiece sound heard only at the ear, the loop asking for the microphone
once and replaying three seconds, TalkBack reading each phase.
Writes: nothing.
"""

from __future__ import annotations

from uia.lang import tr
from uia.nodes import Node, find_all

from . import resources

NAME = "speaker_test"
TITLE = (
    "Test des haut-parleurs : la carte, ses tests et le rappel du volume",
    "Speaker test: the card, its tests and the volume reminder",
)

SOUND_TITLE = "Réglages du son"  # resources.sound.settings: shown only while « Son et micros » is open
CARD_TITLE = "Test des haut-parleurs"  # resources.speaker.title
#: resources.speaker.reminder: shown always, whatever the volume.
REMINDER = "Baissez le volume avant de tester : le son est plafonné au quart de sa force."
#: resources.speaker.test.left, right, both, sweep, loop: the buttons every phone shows, in the card's order.
TEST_LABELS = ("Gauche", "Droite", "Les deux", "Balayage 100 Hz → 10 kHz", "Boucle micro")
EARPIECE_LABEL = "Écouteur d'appel"  # resources.speaker.test.earpiece: only with a built-in earpiece

MANUAL = (
    (
        "Gauche, Droite, Les deux et le balayage, avec un téléphone stéréo ou des écouteurs : chaque son "
        "s'entend du côté nommé, à volume modéré, sans clic au début ni à la fin ; « Oui » ou « Non » "
        "s'inscrit dans la liste des réponses",
        "Left, Right, Both and the sweep, with a stereo phone or headphones: each sound is heard on the "
        "side named, at a moderate volume, with no click at its start or end; « Oui » or « Non » goes "
        "into the list of answers",
    ),
    (
        "Écouteur d'appel : le son s'entend seulement le téléphone à l'oreille, et le haut-parleur "
        "reprend ensuite la musique comme avant",
        "Call earpiece: the sound is heard only with the phone at the ear, and the speaker plays "
        "music as before afterwards",
    ),
    (
        "Boucle micro : le premier toucher demande le micro une seule fois, puis enregistre 3 s et les "
        "rejoue ; un refus le dit sans redemander en boucle",
        "Microphone loop: the first touch asks for the microphone once, then records 3 s and plays "
        "them back; a refusal says so without asking again in a loop",
    ),
    (
        "TalkBack : chaque étape (lecture, enregistrement, question) est lue, chaque bouton porte le "
        "nom de son test",
        "TalkBack: each step (playing, recording, question) is read, each button carries its test's name",
    ),
)


def speaker_card_ready(nodes: list[Node]) -> bool:
    """Whether the dump shows the card's title and its volume reminder."""
    return bool(find_all(nodes, text=CARD_TITLE)) and bool(find_all(nodes, text=REMINDER))


def speaker_tests(nodes: list[Node]) -> list[str]:
    """The test buttons the dump shows, earpiece included, in the dump's order."""
    labels = (*TEST_LABELS, EARPIECE_LABEL)
    return [n.text.strip() for n in nodes if n.text.strip() in labels]


def check_card(ctx) -> None:
    """Asserts the card, its reminder and its five common tests show; logs the earpiece. Nothing is touched.

    The section is unfolded when « Réglages du son » is absent; the page is
    then scrolled to the card's title, its reminder and each label of
    TEST_LABELS in turn, each of which raises UiError when it never shows.
    The earpiece button is looked for in the last dump, where the buttons
    are, and logged.
    """
    d = ctx.device
    resources.open_section(d, "audio", SOUND_TITLE, resources.open_resources(d))
    d.scroll_to(text=CARD_TITLE)
    d.scroll_to(max_swipes=2, text=REMINDER)
    for label in TEST_LABELS:
        d.scroll_to(max_swipes=3, text=label)
    shown = speaker_tests(d.dump())
    earpiece = EARPIECE_LABEL in shown
    ctx.log(
        tr(
            f"boutons vus : {', '.join(shown)} ; écouteur d'appel : {'oui' if earpiece else 'non'}",
            f"buttons seen: {', '.join(shown)}; call earpiece: {'yes' if earpiece else 'no'}",
        )
    )


def run(ctx) -> None:
    ctx.check("carte_haut_parleurs", lambda: check_card(ctx))
    for item in MANUAL:
        ctx.manual(tr(*item))
