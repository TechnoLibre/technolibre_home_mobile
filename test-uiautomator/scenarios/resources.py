"""Options › Ressources système: the sections, a battery level read, the rankings.

Read-only: the scenario opens the Options tab, the « Ressources système »
page, and reads it; nothing is changed or granted. Each check may fail
alone:

- ``sections_ressources``: the page lists its seven sections, « Système »,
  « Batterie », « Réseaux », « Stockage », « Capteurs », « GPS » and
  « Matériel »;
- ``niveau_batterie``: the « Batterie » section, opened when it is
  folded, shows a « Niveau » row whose value reads « N % » (0 to 100), or
  « Non disponible » on a phone that reports no battery level, which is
  logged and passes;
- ``classements``: the « Classement des applis » button of « Système »
  (opened when folded) leads to the rankings screen, which shows its
  three sections, « Données réseau par appli », « Temps d'écran par
  appli » and « Processus d'ERPLibre »; the « Mémoire (PSS) » of each
  ERPLibre process reads « N Mo » (o, Ko, Mo or Go) or « Non disponible ».
  A missing usage access, whose card replaces both rankings, is logged and
  passes: the check never taps « Ouvrir le réglage », so nothing is granted.

Left to a person (MANUAL): the live sensor values and the satellite list,
which need a hand moving the phone and a sky in view; and the rankings
filling in on returning from the usage access setting once it is granted.
"""

from __future__ import annotations

import re

from uia import app
from uia.errors import UiError
from uia.lang import tr
from uia.nodes import Node, find_all

NAME = "resources"
TITLE = (
    "Ressources système : sections, batterie et classements",
    "System resources: sections, battery and rankings",
)

#: The section titles, as the app writes them (resources.section.*).
SECTION_TITLES = ("Système", "Batterie", "Réseaux", "Stockage", "Capteurs", "GPS", "Matériel")
BATTERY_TITLE = "Batterie"
LEVEL_LABEL = "Niveau"  # resources.battery.level
UNAVAILABLE = "Non disponible"  # resources.unavailable
LEVEL_RE = re.compile(r"^(\d{1,3}) %$")
SYSTEM_TITLE = "Système"  # resources.section.system
TOP_BUTTON = "Classement des applis"  # resources.top.open
#: The rankings screen's section titles (resources.top.section.*).
TOP_SECTION_TITLES = ("Données réseau par appli", "Temps d'écran par appli", "Processus d'ERPLibre")
OWN_TITLE = "Processus d'ERPLibre"  # resources.top.section.own
ACCESS_TITLE = "Accès aux données d'utilisation"  # resources.top.access_title
MEMORY_LABEL = "Mémoire (PSS)"  # resources.top.own.memory
MEMORY_RE = re.compile(r"^\d+(\.\d+)? (o|Ko|Mo|Go)$")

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
    (
        "accès aux données d'utilisation accordé dans le réglage : au retour, "
        "les deux classements se remplissent sans toucher Actualiser",
        "usage access granted in the setting: on returning, both rankings fill in without touching Refresh",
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


def missing_top_sections(nodes: list[Node]) -> list[str]:
    """The section titles of TOP_SECTION_TITLES that no node of the dump shows."""
    return [title for title in TOP_SECTION_TITLES if not find_all(nodes, contains=title)]


def usage_access_missing(nodes: list[Node]) -> bool:
    """True when the dump shows the usage access card (ACCESS_TITLE)."""
    return bool(find_all(nodes, text=ACCESS_TITLE))


def own_memory_values(nodes: list[Node]) -> list[str]:
    """The value after each « Mémoire (PSS) » label, in the dump's order.

    Each value is the first non-empty text node after its label. Raises
    UiError when no label is shown, or when a value is missing or neither
    MEMORY_RE nor « Non disponible ».
    """
    labels = find_all(nodes, text=MEMORY_LABEL)
    if not labels:
        raise UiError(tr("ligne « Mémoire (PSS) » introuvable", "the « Mémoire (PSS) » row not found"))
    values = []
    for label in labels:
        after = [n for n in nodes if n.index > label.index and n.text.strip()]
        if not after:
            raise UiError(tr("aucune valeur après « Mémoire (PSS) »", "no value after « Mémoire (PSS) »"))
        value = after[0].text.strip()
        if value != UNAVAILABLE and not MEMORY_RE.match(value):
            raise UiError(tr(f"mémoire illisible : {value!r}", f"unreadable memory: {value!r}"))
        values.append(value)
    return values


def open_resources(d) -> list[Node]:
    """Opens Options › Ressources système from the home and returns the page's dump."""
    app.reset_to_home(d)
    d.tap(d.wait_for(timeout=10, text=app.NAV_OPTIONS, class_name="TextView"))
    app.tap_in_view(d, contains="Ressources système")
    d.wait_for(timeout=15, text=BATTERY_TITLE)
    return d.dump()


def check_sections(ctx) -> None:
    """Asserts the page shows its seven sections."""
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


def check_rankings(ctx) -> None:
    """Opens the rankings from « Système » and asserts its sections and memory values.

    « Système » is tapped open only when its button is not shown. A missing
    usage access is logged, never granted: « Ouvrir le réglage » is not
    tapped.
    """
    d = ctx.device
    nodes = open_resources(d)
    if not find_all(nodes, text=TOP_BUTTON):
        app.tap_in_view(d, nodes=nodes, text=SYSTEM_TITLE)
        d.wait_for(timeout=10, text=TOP_BUTTON)
    app.tap_in_view(d, text=TOP_BUTTON)
    nodes = d.wait_dump(timeout=15, text=OWN_TITLE)
    missing = missing_top_sections(nodes)
    if missing:
        raise UiError(tr(f"sections absentes : {missing}", f"sections missing: {missing}"))
    if usage_access_missing(nodes):
        ctx.log(
            tr(
                "accès aux données d'utilisation non accordé : les classements l'expliquent",
                "usage access not granted: the rankings explain it",
            )
        )
    d.scroll_to(text=MEMORY_LABEL)
    values = own_memory_values(d.dump())
    ctx.log(tr(f"mémoire PSS lue : {values}", f"PSS memory read: {values}"))


def run(ctx) -> None:
    ctx.check("sections_ressources", lambda: check_sections(ctx))
    ctx.check("niveau_batterie", lambda: check_battery(ctx))
    ctx.check("classements", lambda: check_rankings(ctx))
    for item in MANUAL:
        ctx.manual(tr(*item))
