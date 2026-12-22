"""The « Testeur de chargeur et de câble » card of Options › Ressources système › Port USB.

One check:

- ``mesure``: with « Port USB » unfolded, the page scrolled to the card,
  « Mesurer 30 s » runs one measure, and the card is read, without any
  swipe, for MEASURE_WAIT seconds at most until its result shows: a
  verdict word (« Lent », « Correct », « Rapide ») with its mean in mA, or
  the line of an unknown. « Branchez un chargeur, puis mesurez. », what a
  phone on wireless adb reads, and every other unknown are logged and
  pass: the scenario proves the measure ends with a result, not what the
  charger is worth. « Enregistrer » is never touched, so the history
  stays as it was.

Left to a person (MANUAL): two cables compared by name in the history, a
wall charger reading faster than a computer port, a phone without a
current reading saying « Inconnue ».
Writes: nothing.
"""

from __future__ import annotations

import re
import time

from uia import app
from uia.errors import UiTimeout
from uia.lang import tr
from uia.nodes import Node, find_all

from . import resources

NAME = "charger_test"
TITLE = (
    "Testeur de chargeur : une mesure de 30 s, rien d'enregistré",
    "Charger tester: one 30 s measure, nothing saved",
)

CARD_TITLE = "Testeur de chargeur et de câble"  # resources.charger.title
MEASURE_LABEL = "Mesurer 30 s"  # resources.charger.measure
VERDICTS = ("Lent", "Correct", "Rapide")  # resources.charger.verdict.slow, ok, fast
#: The mean under a verdict, as the card writes it.
MA_RE = re.compile(r"^-?\d+ mA$")
#: resources.charger.unknown.*, every reason (the title « Inconnue » left out: the USB source shares it).
UNKNOWN_LINES = (
    "Ce téléphone ne donne pas le courant : pas de verdict.",
    "Branchez un chargeur, puis mesurez.",
    "Le chargeur a été débranché ou changé pendant la mesure.",
    "Trop peu de mesures du courant pour conclure.",
    "Batterie presque pleine : le téléphone ralentit la charge, pas de verdict.",
    "Le téléphone a suspendu la charge (protection de la batterie, chaleur) : pas de verdict.",
    "Ce téléphone donne un courant dont l'unité est incertaine : pas de verdict.",
    "Mesure interrompue.",
)
NOT_PLUGGED = UNKNOWN_LINES[1]  # resources.charger.unknown.not_plugged
#: 30 readings a second apart, and the time to read the result.
MEASURE_WAIT = 45

MANUAL = (
    (
        "Deux câbles mesurés sur le même chargeur et nommés (« câble bleu », « câble rouge ») se "
        "comparent dans « Tests précédents », le plus récent en tête",
        "Two cables measured on the same charger and named (« câble bleu », « câble rouge ») compare in "
        "« Tests précédents », the latest first",
    ),
    (
        "Un chargeur secteur donne un courant plus fort que le port USB d'un ordinateur, avec le même câble",
        "A wall charger gives a stronger current than a computer's USB port, with the same cable",
    ),
    (
        "Un téléphone qui ne donne pas le courant dit « Inconnue », jamais « Lent »",
        "A phone that does not report the current says « Inconnue », never « Lent »",
    ),
)


def result_of(nodes: list[Node]) -> tuple[str, str] | None:
    """The card's result: ("verdict", "<word> <mean>") or ("unknown", <line>); None while none shows.

    Only the nodes after the card's title count, so a word or a current of
    the « Courant et charge » card above is never taken for the result. A
    verdict word counts with the first « N mA » after it.
    """
    titles = find_all(nodes, text=CARD_TITLE)
    if not titles:
        return None
    after = [n for n in nodes if n.index > titles[0].index]
    for i, n in enumerate(after):
        text = n.text.strip()
        if text in UNKNOWN_LINES:
            return "unknown", text
        if text in VERDICTS:
            mean = next((m.text.strip() for m in after[i + 1:] if MA_RE.match(m.text.strip())), None)
            if mean is not None:
                return "verdict", f"{text} {mean}"
    return None


def check_measure(ctx) -> None:
    """Runs one measure and asserts it ends with a verdict and its mean, or an unknown's line; logs it.

    The section is unfolded when « Courant et charge » is absent; the page
    is scrolled to the card, then to « Mesurer 30 s », which is tapped. The
    card is then read every half second, without swiping, until
    result_of finds a result, MEASURE_WAIT seconds at most.
    """
    d = ctx.device
    resources.open_section(d, "usb", resources.USB_TITLE, resources.open_resources(d))
    d.scroll_to(text=CARD_TITLE)
    app.tap_in_view(d, text=MEASURE_LABEL)
    deadline = time.monotonic() + MEASURE_WAIT
    found = result_of(d.dump())
    while found is None:
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(f"aucun résultat de mesure après {MEASURE_WAIT}s", f"no measure result after {MEASURE_WAIT}s")
            )
        time.sleep(0.5)
        found = result_of(d.dump())
    kind, text = found
    if kind == "unknown" and text == NOT_PLUGGED:
        ctx.log(tr(f"aucun chargeur branché (adb sans fil ?) : {text}", f"no charger plugged (wireless adb?): {text}"))
    else:
        ctx.log(tr(f"résultat : {text}", f"result: {text}"))


def run(ctx) -> None:
    ctx.check("mesure", lambda: check_measure(ctx))
    for item in MANUAL:
        ctx.manual(tr(*item))
