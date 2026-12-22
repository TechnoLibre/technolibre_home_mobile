"""The « Rapport matériel » page of Options › Ressources système: its preview, never shared.

Two checks, each opening the page from the « Rapport matériel › » button
at the top of Ressources:

- ``apercu``: the page shows its title « Rapport matériel » and a text
  preview holding « == Système == » and « == Réseaux == », the first and
  last sections; no text of the page reads as a MAC address (MAC_RE);
  « Partager » shows, and is never touched;
- ``json``: « JSON » turns the preview into the JSON, which holds
  ``"format": "erplibre-hardware-report"``.

Left to a person (MANUAL): the share sheet offering the two files, a mail
app attaching both, TalkBack reading the preview.
Writes: nothing.
"""

from __future__ import annotations

import re

from uia import app
from uia.errors import UiError
from uia.lang import tr
from uia.nodes import Node, find_all

from . import resources

NAME = "hardware_report"
TITLE = (
    "Rapport matériel : aperçu sans identifiant, partage non touché",
    "Hardware report: preview without identifiers, share not tapped",
)

REPORT_BUTTON_ID = "res-report"  # the « Rapport matériel › » button of Ressources
OPEN_LABEL = "Rapport matériel ›"  # resources.report.open
PAGE_TITLE = "Rapport matériel"  # resources.report.title
SHARE_LABEL = "Partager"  # resources.report.share
JSON_LABEL = "JSON"  # resources.report.view_json
FIRST_HEADING = "== Système =="  # resources.section.system, as the text report heads it
LAST_HEADING = "== Réseaux =="  # resources.section.networks
JSON_FORMAT = '"format": "erplibre-hardware-report"'
#: Six pairs of hex digits joined by colons: a MAC address, or a Bluetooth one.
MAC_RE = re.compile(r"\b([0-9a-f]{2}:){5}[0-9a-f]{2}\b", re.I)
#: Every part of the phone is read before the preview shows.
REPORT_WAIT = 20

MANUAL = (
    (
        "« Partager » ouvre la feuille de partage avec deux fichiers, rapport-materiel-<date>.txt et .json",
        "« Partager » opens the share sheet with two files, rapport-materiel-<date>.txt and .json",
    ),
    (
        "Une appli de courriel choisie dans la feuille joint les deux fichiers ; le texte ne porte ni nom du Wi-Fi "
        "ni nom d'un appareil Bluetooth",
        "A mail app picked in the sheet attaches both files; the text carries neither the Wi-Fi name nor a "
        "Bluetooth device's name",
    ),
    (
        "Avec TalkBack, l'aperçu se lit, et « Texte » et « JSON » disent lequel est enfoncé",
        "With TalkBack, the preview is read, and « Texte » and « JSON » say which one is pressed",
    ),
)


def page_text(nodes: list[Node]) -> str:
    """Every text and content-desc of the dump, one per line: the preview whole, wherever its lines fall."""
    return "\n".join(part for n in nodes for part in (n.text, n.content_desc) if part)


def mac_like(nodes: list[Node]) -> list[str]:
    """The texts and content-descs of the dump that hold something read as a MAC address."""
    return [part for n in nodes for part in (n.text, n.content_desc) if part and MAC_RE.search(part)]


def open_report(d) -> list[Node]:
    """Opens the report from the top of Ressources; returns the first dump whose preview shows FIRST_HEADING."""
    nodes = resources.open_resources(d)
    app.tap_in_view(d, nodes=nodes, resource_id=REPORT_BUTTON_ID)
    return d.wait_dump(timeout=REPORT_WAIT, contains=FIRST_HEADING)


def check_preview(ctx) -> None:
    """Asserts the title, both headings and « Partager », and no MAC-like text; « Partager » is not touched."""
    nodes = open_report(ctx.device)
    if not find_all(nodes, text=PAGE_TITLE):
        raise UiError(tr(f"titre « {PAGE_TITLE} » absent", f"title « {PAGE_TITLE} » missing"))
    text = page_text(nodes)
    if LAST_HEADING not in text:
        raise UiError(tr(f"« {LAST_HEADING} » absent de l'aperçu", f"« {LAST_HEADING} » missing from the preview"))
    found = mac_like(nodes)
    if found:
        raise UiError(
            tr(f"adresse MAC dans l'aperçu : {found[0][:80]!r}", f"MAC address in the preview: {found[0][:80]!r}")
        )
    if not find_all(nodes, text=SHARE_LABEL):
        raise UiError(tr(f"bouton « {SHARE_LABEL} » absent", f"button « {SHARE_LABEL} » missing"))


def check_json(ctx) -> None:
    """Taps « JSON » and asserts the preview turns into the report's JSON."""
    d = ctx.device
    open_report(d)
    app.tap_in_view(d, text=JSON_LABEL)
    nodes = d.wait_dump(timeout=10, contains=JSON_FORMAT)
    found = mac_like(nodes)
    if found:
        raise UiError(
            tr(f"adresse MAC dans le JSON : {found[0][:80]!r}", f"MAC address in the JSON: {found[0][:80]!r}")
        )


def run(ctx) -> None:
    ctx.check("apercu", lambda: check_preview(ctx))
    ctx.check("json", lambda: check_json(ctx))
    for item in MANUAL:
        ctx.manual(tr(*item))
