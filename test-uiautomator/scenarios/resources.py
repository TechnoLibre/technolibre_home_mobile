"""Options › Ressources système: the sections, and a battery level read.

Read-only: the scenario opens the Options tab, the « Ressources système »
page, and reads it; nothing is changed or granted. Each check may fail
alone:

- ``sections_ressources``: the page lists its six sections, « Système »,
  « Batterie », « Réseaux », « Stockage », « Capteurs » and « GPS »;
- ``niveau_batterie``: the « Batterie » section, opened when it is
  folded, shows a « Niveau » row whose value reads « N % » (0 to 100), or
  « Non disponible » on a phone that reports no battery level, which is
  logged and passes.

Left to a person (MANUAL): the live sensor values and the satellite list,
which need a hand moving the phone and a sky in view.
"""

from __future__ import annotations

import re

from uia import app
from uia.errors import UiError
from uia.lang import tr
from uia.nodes import Node, find_all

NAME = "resources"
TITLE = ("Ressources système : sections et batterie", "System resources: sections and battery")

#: The section titles, as the app writes them (resources.section.*).
SECTION_TITLES = ("Système", "Batterie", "Réseaux", "Stockage", "Capteurs", "GPS")
BATTERY_TITLE = "Batterie"
LEVEL_LABEL = "Niveau"  # resources.battery.level
UNAVAILABLE = "Non disponible"  # resources.unavailable
LEVEL_RE = re.compile(r"^(\d{1,3}) %$")

# Each item is a (French, English) pair.
MANUAL = (
    (
        "section Capteurs ouverte, téléphone bougé : les valeurs changent, et cessent en quittant la page",
        "Sensors section open, phone moved: the values change, and stop when the page is left",
    ),
    (
        "section GPS ouverte en extérieur : les satellites listés apparaissent, et cessent en quittant la page",
        "GPS section open outdoors: the satellites listed appear, and stop when the page is left",
    ),
)


def missing_sections(nodes: list[Node]) -> list[str]:
    """The section titles of SECTION_TITLES that no node of the dump shows."""
    return [title for title in SECTION_TITLES if not find_all(nodes, contains=title)]


def battery_level(nodes: list[Node]) -> int | None:
    """The battery percentage the screen shows, None when it reads « Non disponible ».

    The value is the text node right after the « Niveau » label. Raises
    UiError when the label is absent or its value is neither « N % » with N
    from 0 to 100 nor « Non disponible ».
    """
    labels = find_all(nodes, text=LEVEL_LABEL)
    if not labels:
        raise UiError(tr("ligne « Niveau » introuvable", "the « Niveau » row not found"))
    after = [n for n in nodes if n.index > labels[0].index and n.text.strip()]
    if not after:
        raise UiError(tr("aucune valeur après « Niveau »", "no value after « Niveau »"))
    value = after[0].text.strip()
    if value == UNAVAILABLE:
        return None
    m = LEVEL_RE.match(value)
    if not m or int(m.group(1)) > 100:
        raise UiError(tr(f"niveau illisible : {value!r}", f"unreadable level: {value!r}"))
    return int(m.group(1))


def open_resources(d) -> list[Node]:
    """Opens Options › Ressources système from the home and returns the page's dump."""
    app.reset_to_home(d)
    d.tap(d.wait_for(timeout=10, text=app.NAV_OPTIONS, class_name="TextView"))
    app.tap_in_view(d, contains="Ressources système")
    d.wait_for(timeout=15, text=BATTERY_TITLE)
    return d.dump()


def check_sections(ctx) -> None:
    """Asserts the page shows its six sections."""
    nodes = open_resources(ctx.device)
    missing = missing_sections(nodes)
    if missing:
        raise UiError(tr(f"sections absentes : {missing}", f"sections missing: {missing}"))


def check_battery(ctx) -> None:
    """Opens « Batterie » when folded and asserts its « Niveau » row reads a percentage."""
    d = ctx.device
    nodes = open_resources(d)
    if not find_all(nodes, text=LEVEL_LABEL):
        app.tap_in_view(d, nodes=nodes, text=BATTERY_TITLE)
        d.wait_for(timeout=10, text=LEVEL_LABEL)
        nodes = d.dump()
    level = battery_level(nodes)
    if level is None:
        ctx.log(tr("niveau de batterie non disponible sur ce téléphone", "battery level not available on this phone"))
    else:
        ctx.log(tr(f"niveau de batterie lu : {level} %", f"battery level read: {level} %"))


def run(ctx) -> None:
    ctx.check("sections_ressources", lambda: check_sections(ctx))
    ctx.check("niveau_batterie", lambda: check_battery(ctx))
    for item in MANUAL:
        ctx.manual(tr(*item))
