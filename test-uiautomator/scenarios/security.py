"""Options › Sécurité and its good-practices guide, read-only.

Each check starts from the home screen, the Options page opened:

- ``page``: the row « Sécurité » opens the security page, whose summary
  card « Par où commencer » and tool « Bonnes pratiques » show;
- ``bonnes_pratiques``: the card's « Lire les bonnes pratiques › » opens
  the guide on its title and its first topic « Votre compte ERPLibre »,
  and its « Sur cette page » lists the last, « Téléphone perdu ou volé »;
- ``taille_texte``: the guide's « Agrandir le texte » turns into
  « Diminuer le texte » once tapped, and back on the second tap; the size
  is not stored.

The guide's buttons that open a screen (Options rows, Android's developer
options) are never touched: the developer options would leave the app.
They, and the reading of the pages by TalkBack, are MANUAL lines. Writes
nothing: no note, no setting, nothing sent to a server.
"""

from __future__ import annotations

import re

from uia import app, options
from uia.errors import UiError
from uia.lang import tr
from uia.nodes import Node, find_all

NAME = "security"
TITLE = ("Sécurité : la page et le guide des bonnes pratiques", "Security: the page and the good-practices guide")

ROW_TITLE = "Sécurité"  # security.title: the Options row's content-desc and the page's title
SUMMARY_TITLE = "Par où commencer"  # security.summary.title
#: The summary card's button (security.summary.read); the « › » after the label is aria-hidden.
READ_RE = re.compile(r"^\s*Lire les bonnes pratiques\s*›?\s*$")
#: The tool's button: its title, alone or followed by its line (security.practices.title, security.tools.practices).
TOOL_RE = re.compile(r"^\s*Bonnes pratiques(\s|$)")
GUIDE_TITLE = "Bonnes pratiques"  # security.practices.title
FIRST_TOPIC = "Votre compte ERPLibre"  # security.practices.account.title
LAST_TOPIC = "Téléphone perdu ou volé"  # security.practices.lost.title
#: The text size button (guide.larger, guide.smaller): its label names what a tap does next.
LARGER_RE = re.compile(r"^\s*Agrandir le texte\s*$")
SMALLER_RE = re.compile(r"^\s*Diminuer le texte\s*$")
#: The « Sur cette page » chip of the last topic.
LAST_TOC_RE = re.compile(rf"^\s*{re.escape(LAST_TOPIC)}\s*$")
WAIT = 15

MANUAL = (
    (
        "dans Bonnes pratiques, chaque bouton « Ouvrir … › » mène à la ligne ou à la page qu'il nomme",
        "in Good practices, each « Open … › » button leads to the row or page it names",
    ),
    (
        "sur le téléphone, « Ouvrir les options pour les développeurs » les ouvre, ou dit sous le bouton qu'Android ne l'a pas fait",
        "on the phone, « Open developer options » opens them, or says under the button that Android did not",
    ),
    (
        "TalkBack lit chaque outil de la page Sécurité par son titre puis sa ligne, et chaque avertissement par « Attention : »",
        "TalkBack reads each tool of the Security page by its title then its line, and each warning by « Attention : »",
    ),
)


def page_ready(nodes: list[Node]) -> bool:
    """Whether the dump is the security page: its summary card's title and the tool."""
    return bool(find_all(nodes, text=SUMMARY_TITLE)) and bool(find_all(nodes, regex=TOOL_RE))


def open_security(d) -> list[Node]:
    """From anywhere: Options › « Sécurité »; returns the dump once the page shows its summary and tool."""
    options.open_page(d, app.reset_to_home(d))
    options.open_row(d, ROW_TITLE)
    return d.wait_dump(timeout=WAIT, text=SUMMARY_TITLE)


def open_guide(d) -> list[Node]:
    """Opens the guide from the summary card; returns the dump once its first topic shows."""
    open_security(d)
    app.tap_in_view(d, regex=READ_RE)
    return d.wait_dump(timeout=WAIT, text=FIRST_TOPIC)


def check_page(ctx) -> None:
    """Asserts the row opens the page with its summary card and its tool."""
    nodes = open_security(ctx.device)
    if not page_ready(nodes):
        raise UiError(tr("la page Sécurité n'affiche pas sa carte et son outil", "the Security page lacks its card and tool"))


def check_guide(ctx) -> None:
    """Asserts the guide opens on its title and first topic, and « Sur cette page » lists the last one."""
    d = ctx.device
    nodes = open_guide(d)
    if not find_all(nodes, text=GUIDE_TITLE):
        raise UiError(tr(f"titre « {GUIDE_TITLE} » absent", f"title « {GUIDE_TITLE} » missing"))
    if not find_all(nodes, regex=LAST_TOC_RE):
        raise UiError(tr(f"« {LAST_TOPIC} » absent de « Sur cette page »", f"« {LAST_TOPIC} » missing from « On this page »"))


def check_text_size(ctx) -> None:
    """Taps the guide's text size button twice; asserts its label after each tap."""
    d = ctx.device
    nodes = open_guide(d)
    app.tap_in_view(d, nodes=nodes, regex=LARGER_RE)
    d.wait_dump(timeout=WAIT, regex=SMALLER_RE)
    app.tap_in_view(d, regex=SMALLER_RE)
    d.wait_dump(timeout=WAIT, regex=LARGER_RE)


def run(ctx) -> None:
    ctx.check("page", lambda: check_page(ctx))
    ctx.check("bonnes_pratiques", lambda: check_guide(ctx))
    ctx.check("taille_texte", lambda: check_text_size(ctx))
    for item in MANUAL:
        ctx.manual(tr(*item))
