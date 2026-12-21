"""Options › Ressources système: the sections, a battery level read, the USB port, the rankings.

Read-only: the scenario opens the Options tab, the « Ressources système »
page, and reads it; nothing is changed or granted. Each check may fail
alone:

- ``sections_ressources``: the page lists its four family headings,
  « Système », « Énergie », « Matériel » and « Connectivité », and its
  thirteen sections, from « Système » to « Localisation (GPS) »;
- ``niveau_batterie``: the « Batterie et charge » section, opened when it
  is folded, shows a « Niveau » row whose value reads « N % » (0 to 100), or
  « Non disponible » on a phone that reports no battery level, which is
  logged and passes;
- ``port_usb``: the « Port USB » section, opened when folded, answers its
  « Courant et charge » card: its « Charge » row reads one of the charge
  statuses (waited for while the card reads « … »), « Non disponible »
  fails; the charge, the current and, after at most three swipes, the
  « Débogage USB » row are logged. « Ouvrir les options pour les
  développeurs » is never touched, as it leaves the app;
- ``classements``: the « Classement des applis » button of « Système »
  (opened when folded) leads to the rankings screen, which shows its
  three sections, « Données réseau par appli », « Temps d'écran par
  appli » and « Processus d'ERPLibre »; the « Mémoire (PSS) » of each
  ERPLibre process reads « N Mo » (o, Ko, Mo or Go) or « Non disponible ».
  A missing usage access, whose card replaces both rankings, is logged and
  passes: the check never taps « Ouvrir le réglage », so nothing is granted.

Left to a person (MANUAL): the live sensor values and the satellite list,
which need a hand moving the phone and a sky in view; the rankings
filling in on returning from the usage access setting once it is granted;
and the USB port with a cable, a computer or an OTG device plugged in.
"""

from __future__ import annotations

import re
import time

from uia import app
from uia.errors import UiError, UiTimeout
from uia.lang import tr
from uia.nodes import Node, find_all

NAME = "resources"
TITLE = (
    "Ressources système : sections, batterie, port USB et classements",
    "System resources: sections, battery, USB port and rankings",
)

#: The family headings, as the app writes them (resources.family.*), in the page's order.
FAMILY_TITLES = ("Système", "Énergie", "Matériel", "Connectivité")
#: The section titles, as the app writes them (resources.section.*), in the page's order.
SECTION_TITLES = (
    "Système",
    "Puce et mémoire",
    "Stockage",
    "Batterie et charge",
    "Port USB",
    "Écran",
    "Son et micros",
    "Boutons et vibreur",
    "Caméras et lampe",
    "Capteurs",
    "Autres composants",
    "Réseaux",
    "Localisation (GPS)",
)
BATTERY_TITLE = "Batterie et charge"  # resources.section.battery
LEVEL_LABEL = "Niveau"  # resources.battery.level
UNAVAILABLE = "Non disponible"  # resources.unavailable
USB_TITLE = "Courant et charge"  # resources.usb.power: the first card of « Port USB »
USB_CHARGE_LABEL = "Charge"  # resources.usb.status
USB_CURRENT_LABEL = "Courant"  # resources.usb.current
USB_VOLTAGE_LABEL = "Tension"  # resources.usb.voltage
USB_DEBUG_LABEL = "Débogage USB"  # resources.usb.adb
USB_DEV_LABEL = "Options pour les développeurs"  # resources.usb.dev_options: the row after « Débogage USB »
#: What « Charge » may read (resources.usb.status.*).
USB_STATUSES = ("En charge", "Se décharge", "Branché, ne charge pas", "Pleine", "Inconnue")
#: How long the USB card may read before the check fails, in seconds.
USB_WAIT = 15
LEVEL_RE = re.compile(r"^(\d{1,3}) %$")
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
    (
        "Port USB, câble branché sur un ordinateur : « Ordinateur » se lit « Relié » ; choisir « Transfert de "
        "fichiers » dans la notification USB ajoute la ligne « Transfert de fichiers (MTP) · Actif » au "
        "rafraîchissement suivant, et « Recharge seulement » la remplace par « Aucun, recharge seulement »",
        "USB port, cable plugged into a computer: « Ordinateur » reads « Relié »; choosing « File transfer » "
        "in the USB notification adds the « Transfert de fichiers (MTP) · Actif » row at the next refresh, "
        "and « Charging only » replaces it with « Aucun, recharge seulement »",
    ),
    (
        "Port USB, sur un chargeur : « Charge » se lit « En charge », « Courant » dit « vers la batterie » et "
        "« Puissance de charge » donne quelques watts ; débranché, « Se décharge », « depuis la batterie » et "
        "plus de puissance",
        "USB port, on a charger: « Charge » reads « En charge », « Courant » says « vers la batterie » and "
        "« Puissance de charge » gives a few watts; unplugged, « Se décharge », « depuis la batterie » and "
        "no power row",
    ),
    (
        "Port USB, une clé ou un clavier branché par un adaptateur OTG : « Appareils USB (OTG) » compte 1, "
        "le bloc porte son nom, son type et son identifiant « xxxx:xxxx », sans numéro de série",
        "USB port, a USB key or keyboard plugged through an OTG adapter: « Appareils USB (OTG) » counts 1, "
        "the block carries its name, its type and its « xxxx:xxxx » id, without a serial number",
    ),
)


def missing_sections(nodes: list[Node]) -> list[str]:
    """The family and section titles of FAMILY_TITLES and SECTION_TITLES that no node of the dump shows."""
    return [title for title in (*FAMILY_TITLES, *SECTION_TITLES) if not find_all(nodes, contains=title)]


def section_head_id(section: str) -> str:
    """The id of a section's fold button (sectionHeadId in resources_view.ts), its resource-id in a dump.

    A section title may repeat a family heading or a « Sur cette page »
    button (« Système » names all three): the id is the one handle that
    names the fold button alone.
    """
    return f"res-{section}-head"


def open_section(d, section: str, marker: str, nodes: list[Node] | None = None) -> list[Node]:
    """Unfolds the section whose id is section unless the dump shows marker; returns a dump showing marker.

    marker is a text only the open section shows (a card title, a row
    label): its absence says the section is folded. nodes, when given, is
    the dump just read of the page.
    """
    nodes = d.dump() if nodes is None else nodes
    if find_all(nodes, text=marker):
        return nodes
    app.tap_in_view(d, nodes=nodes, resource_id=section_head_id(section))
    return d.wait_dump(timeout=10, text=marker)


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


def _texts(nodes: list[Node]) -> list[str]:
    """The non-empty texts of the dump, stripped, in its order."""
    return [n.text.strip() for n in nodes if n.text.strip()]


def _usb_card(nodes: list[Node]) -> list[str] | None:
    """The texts after the « Courant et charge » title, None when the title is absent.

    The battery section above has rows of the same names (« Tension »): the
    card's own rows are read after its title only.
    """
    texts = _texts(nodes)
    if USB_TITLE not in texts:
        return None
    return texts[texts.index(USB_TITLE) + 1 :]


def usb_answered(nodes: list[Node]) -> bool:
    """Whether the « Courant et charge » card is read: it shows its « Charge » row, or « Non disponible »."""
    card = _usb_card(nodes)
    if not card:
        return False
    return card[0] == UNAVAILABLE or USB_CHARGE_LABEL in card


def _before(texts: list[str], label: str, next_label: str) -> str | None:
    """The text right before next_label, the first after label: the value of label's row, its hint skipped."""
    if label not in texts:
        return None
    rest = texts[texts.index(label) + 1 :]
    if next_label not in rest:
        return None
    at = rest.index(next_label)
    return rest[at - 1] if at > 0 else None


def usb_reading(nodes: list[Node]) -> dict[str, str | None]:
    """The charge and the current the « Courant et charge » card shows.

    current is the value of the « Courant » row (the text before « Tension »,
    its hint skipped), None when not in the dump. Raises UiError when the
    card reads « Non disponible », or its « Charge » row is absent or reads
    none of USB_STATUSES.
    """
    card = _usb_card(nodes)
    if card is None:
        raise UiError(tr(f"carte « {USB_TITLE} » introuvable", f"the « {USB_TITLE} » card not found"))
    if card and card[0] == UNAVAILABLE:
        raise UiError(tr("la carte du port USB se lit « Non disponible »", "the USB port card reads « Non disponible »"))
    if USB_CHARGE_LABEL not in card:
        raise UiError(tr(f"ligne « {USB_CHARGE_LABEL} » introuvable", f"the « {USB_CHARGE_LABEL} » row not found"))
    at = card.index(USB_CHARGE_LABEL)
    charge = card[at + 1] if at + 1 < len(card) else None
    if charge not in USB_STATUSES:
        raise UiError(tr(f"charge illisible : {charge!r}", f"unreadable charge: {charge!r}"))
    return {"charge": charge, "current": _before(card, USB_CURRENT_LABEL, USB_VOLTAGE_LABEL)}


def usb_debugging(nodes: list[Node]) -> str | None:
    """The value of the « Débogage USB » row (its hint skipped), None when not in the dump."""
    return _before(_texts(nodes), USB_DEBUG_LABEL, USB_DEV_LABEL)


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
    """Asserts the page shows its four families and thirteen sections."""
    nodes = open_resources(ctx.device)
    missing = missing_sections(nodes)
    if missing:
        raise UiError(tr(f"sections absentes : {missing}", f"sections missing: {missing}"))


def check_battery(ctx) -> None:
    """Opens « Batterie et charge » when folded and asserts its « Niveau » row reads a percentage."""
    d = ctx.device
    nodes = open_section(d, "battery", LEVEL_LABEL, open_resources(d))
    level = battery_level(nodes)
    if level is None:
        ctx.log(tr("niveau de batterie non disponible sur ce téléphone", "battery level not available on this phone"))
    else:
        ctx.log(tr(f"niveau de batterie lu : {level} %", f"battery level read: {level} %"))


def check_usb(ctx) -> None:
    """Asserts the « Courant et charge » card of « Port USB » answered; logs the charge, current and debugging.

    The section is unfolded when the card title is absent, the page
    scrolled to that title, and the card waited for USB_WAIT seconds while
    it reads « … ». The page is then scrolled to « Débogage USB », at most
    three swipes; not reached, it logs as « ? ». Nothing is touched.
    """
    d = ctx.device
    open_section(d, "usb", USB_TITLE, open_resources(d))
    d.scroll_to(text=USB_TITLE)
    deadline = time.monotonic() + USB_WAIT
    nodes = d.dump()
    while not usb_answered(nodes):
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(f"la carte « {USB_TITLE} » ne se lit pas après {USB_WAIT}s",
                   f"the « {USB_TITLE} » card does not read after {USB_WAIT}s")
            )
        time.sleep(0.5)
        nodes = d.dump()
    reading = usb_reading(nodes)
    try:
        d.scroll_to(max_swipes=3, text=USB_DEBUG_LABEL)
        debugging = usb_debugging(d.dump()) or "?"
    except UiError:
        debugging = "?"
    ctx.log(
        tr(
            f"charge : {reading['charge']} ; courant : {reading['current'] or '?'} ; débogage USB : {debugging}",
            f"charge: {reading['charge']}; current: {reading['current'] or '?'}; USB debugging: {debugging}",
        )
    )


def check_rankings(ctx) -> None:
    """Opens the rankings from « Système » and asserts its sections and memory values.

    « Système » is unfolded only when its button is not shown. A missing
    usage access is logged, never granted: « Ouvrir le réglage » is not
    tapped.
    """
    d = ctx.device
    open_section(d, "system", TOP_BUTTON, open_resources(d))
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
    ctx.check("port_usb", lambda: check_usb(ctx))
    ctx.check("classements", lambda: check_rankings(ctx))
    for item in MANUAL:
        ctx.manual(tr(*item))
