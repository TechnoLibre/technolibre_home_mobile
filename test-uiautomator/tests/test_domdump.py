"""Offline tests of the screen read from the DOM (uia.domdump): no phone, no adb.

Snapshots are written by hand in the shape SNAPSHOT_EXPRESSION returns;
boxes are given in screen pixels of a 1440 x 2712 phone whose WebView
starts at y 98, at devicePixelRatio 3.5, and turned into CSS pixels by
css(). The DevTools side is test_webview's fake on 127.0.0.1. The texts
are invented, except in ApproachFixtureTest, which rebuilds the approach
overlay of tests/fixtures/nfc_approach_written.xml from the app's own
strings.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import re
import socket
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"
sys.path.insert(0, str(Path(__file__).resolve().parent))  # test_webview's fakes

from test_bench_setup import RecordingDevice  # noqa: E402
from test_webview import WINDOWS_APP, WINDOWS_DIALOG, AdbFake, FakeDevTools  # noqa: E402

import run  # noqa: E402
from uia import device as device_module  # noqa: E402
from uia import domdump, nfc, webview  # noqa: E402
from uia.config import KNOWN_KEYS, fast_dump_enabled  # noqa: E402
from uia.device import LAST_SEEN_SUFFIX, PACKAGE, Device  # noqa: E402
from uia.nodes import find_all, parse_dump  # noqa: E402
from uia.redact import mask_fields  # noqa: E402

DPR = 3.5
TOP = 98  # the WebView's top on the screen
FIXTURES = Path(__file__).resolve().parent / "fixtures"
WRITTEN = (FIXTURES / "nfc_approach_written.xml").read_text(encoding="utf-8")
PAGE = (0, 98, 1440, 2712)


def css(x1: int, y1: int, x2: int, y2: int) -> list[float]:
    """The CSS box [left, top, width, height] that the WebView shows at screen bounds (x1, y1, x2, y2)."""
    return [x1 / DPR, (y1 - TOP) / DPR, (x2 - x1) / DPR, (y2 - y1) / DPR]


def el(tag: str, *children, box=PAGE, display: str = "block", attrs: dict | None = None, **flags) -> dict:
    """A snapshot element: tag, box in screen pixels, computed display, attributes, flags (sc, fo, pos…)."""
    n = {"t": tag, "r": css(*box), "d": display, **flags}
    if attrs:
        n["a"] = attrs
    if children:
        n["c"] = list(children)
    return n


def text(value: str, box=PAGE) -> dict:
    return {"x": value, "r": css(*box)}


def snapshot(body: dict, **top) -> dict:
    data = {"v": "visible", "f": True, "dpr": DPR, "w": 1440 / DPR, "h": (2712 - TOP) / DPR, "rs": 0, "af": 1}
    data.update(top)
    data["b"] = body
    return data


def native(webview_bounds: str = "[0,98][1440,2712]") -> str:
    """A uiautomator dump of the app with an empty page: the window, android:id/content, the WebView."""

    def node(rid: str, cls: str, bounds: str) -> str:
        return f'<node index="0" text="" resource-id="{rid}" class="{cls}" package="{PACKAGE}" bounds="{bounds}"'

    return (
        "<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation=\"0\">"
        + node("", "android.widget.FrameLayout", "[0,0][1440,2712]")
        + ">"
        + node("android:id/content", "android.widget.FrameLayout", "[0,0][1440,2712]")
        + ">"
        + node("", domdump.WEBVIEW_CLASS, webview_bounds)
        + ">"
        + node("", domdump.WEBVIEW_CLASS, webview_bounds)
        + " /></node></node></node></hierarchy>"
    )


TEMPLATE = native()


def page_nodes(body: dict, **top):
    """The nodes under the page's root WebView that dom_dump builds for body."""
    xml, nodes = domdump.dom_dump(snapshot(body, **top), TEMPLATE)
    root = [n for n in nodes if n.class_name == domdump.WEBVIEW_CLASS][1]
    return [n for n in nodes[root.index + 1 :] if n.depth > root.depth]


def short(nodes) -> list[tuple]:
    """(depth under <body>'s level, short class, text, content-desc) of each node."""
    return [(n.depth - nodes[0].depth, n.class_name.rsplit(".", 1)[-1], n.text, n.content_desc) for n in nodes]


class RoleTest(unittest.TestCase):
    def test_roles_from_tags_and_attributes(self):
        cases = [
            (el("button"), "button"),
            (el("button", attrs={"aria-pressed": "false"}), "togglebutton"),
            (el("button", attrs={"aria-haspopup": "menu"}), "popupbutton"),
            (el("button", attrs={"aria-haspopup": "false"}), "button"),
            (el("a", attrs={"href": "#"}), "link"),
            (el("a"), "generic"),
            (el("input", attrs={"type": "checkbox"}), "checkbox"),
            (el("input", attrs={"type": "password"}), "textbox"),
            (el("input"), "textbox"),
            (el("div", attrs={"role": "tab"}), "tab"),
            (el("div", attrs={"role": "presentation"}), "none"),
            (el("div", attrs={"role": "presentation"}, fo=1), "generic"),
            (el("h2"), "heading"),
            (el("section"), "section"),
            (el("section", attrs={"aria-label": "Zone"}), "section"),
            (el("img", attrs={"alt": ""}), "none"),
        ]
        for n, role in cases:
            self.assertEqual(domdump.role_of(n), role, n)

    def test_classes(self):
        body = el(
            "body",
            el("h1", text("Titre")),
            el("p", text("Paragraphe")),
            el("ul", el("li", text("Élément")), attrs={"aria-label": "Liste"}),
            el("nav", el("p", text("Lien")), attrs={"aria-label": "Navigation"}),
            el("div", el("button", text("Onglet"), attrs={"role": "tab"}), attrs={"role": "tablist"}),
            el("div", el("p", text("Dans le dialogue")), attrs={"role": "dialog"}),
            el("button", text("Basculer"), attrs={"aria-pressed": "true"}),
            el("input", attrs={"type": "checkbox"}),
            el("textarea", val="note"),
            el("div", el("input", attrs={"type": "radio"}), attrs={"role": "radiogroup"}),
        )
        classes = [n.class_name for n in page_nodes(body)]
        self.assertEqual(
            classes,
            [
                "android.view.View",
                "android.widget.TextView",
                "android.widget.TextView",
                "android.widget.ListView",
                "android.view.View",
                "com.google.android.material.navigation.NavigationView",
                "android.widget.TextView",
                "android.view.ViewGroup",
                "android.view.View",
                "android.app.AlertDialog",
                "android.widget.TextView",
                "android.widget.ToggleButton",
                "android.widget.CheckBox",
                "android.widget.EditText",
                "android.widget.RadioGroup",
                "android.widget.RadioButton",
            ],
        )


class InclusionTest(unittest.TestCase):
    def test_plain_containers_hand_their_children_up(self):
        body = el(
            "body",
            el("div", el("span", el("p", text("Un")), display="block"), display="flex"),
            el("div", el("div", el("p", text("Deux")), display="block"), display="block"),
        )
        self.assertEqual(
            short(page_nodes(body)), [(0, "View", "", ""), (1, "TextView", "Un", ""), (1, "TextView", "Deux", "")]
        )

    def test_id_aria_layer_and_inline_content_keep_a_generic_element(self):
        body = el(
            "body",
            el("div", el("p", text("Avec id")), attrs={"id": "zone"}),
            el("div", el("p", text("Positionné")), pos="relative", ly=1),
            el("div", el("div", display="block"), ly=1),  # a layer without content: an empty track
            el("div", el("span", text("Bloc"), display="inline"), display="block"),
            el("div", attrs={"id": "vide"}),
        )
        found = short(page_nodes(body))
        self.assertEqual(
            found,
            [
                (0, "View", "", ""),
                (1, "View", "", ""),
                (2, "TextView", "Avec id", ""),
                (1, "View", "", ""),
                (2, "TextView", "Positionné", ""),
                (1, "TextView", "Bloc", ""),
                (1, "TextView", "", ""),
            ],
        )
        self.assertEqual(page_nodes(body)[-1].resource_id, "vide")

    def test_own_click_listener_keeps_a_generic_element(self):
        # A section header: a flex <div> with a click listener, its title and its ▼ in spans
        header = el(
            "div",
            el("span", text("🔔 Rubrique")),
            el("span", text("▼")),
            display="flex",
            box=(56, 900, 1386, 1090),
            ck=1,
        )
        row = el("li", header, attrs={"id": "rubrique"}, box=(56, 900, 1386, 1090))
        nodes = page_nodes(el("body", el("ul", row, attrs={"id": "liste"})))
        self.assertEqual(short(nodes)[2:], [(2, "View", "", ""), (3, "TextView", "🔔 Rubrique▼", "")])
        self.assertEqual(nodes[3].bounds, (56, 900, 1386, 1090))
        self.assertFalse(nodes[3].clickable)
        silent = el("div", el("span", text("Titre")), el("span", text("▲")), display="flex")
        self.assertEqual(
            short(page_nodes(el("body", silent, el("p", text("Corps")))))[1:],
            [(1, "TextView", "Titre", ""), (1, "TextView", "▲", ""), (1, "TextView", "Corps", "")],
        )

    def test_list_marker_of_a_list_item(self):
        # A <li> of a disc list holding a button: its marker « • » shows beside the button, in the gutter
        def row(y: int, **flags) -> dict:
            button = el(
                "button", el("span", text("Note")), attrs={"aria-label": "Note"}, box=(87, y, 871, y + 126), fo=1
            )
            return el("li", button, display="list-item", box=(87, y, 1351, y + 126), **flags)

        marker = {"k": "disc", "x": "", "fs": 16, "ins": 0}
        nodes = page_nodes(el("body", el("ul", row(2044, lm=marker), row(2191), attrs={"aria-label": "Notes"})))
        self.assertEqual(
            short(nodes)[1:],
            [
                (1, "ListView", "", ""),
                (2, "View", "", ""),
                (3, "View", "• ", ""),
                (3, "Button", "", "Note"),
                (2, "View", "", ""),
                (3, "Button", "", "Note"),
            ],
        )
        x1, y1, x2, y2 = nodes[3].bounds
        for got, want in zip((x1, y1, x2, y2), (42, 2061, 66, 2142), strict=True):
            self.assertLessEqual(abs(got - want), domdump.BOUNDS_TOLERANCE, nodes[3].bounds)
        self.assertFalse(nodes[3].clickable)

    def test_list_marker_text(self):
        cases = [
            ({"k": "circle", "x": ""}, "◦ "),
            ({"k": "square", "x": ""}, "▪ "),
            ({"k": '"- "', "x": ""}, "- "),
            ({"k": "disc", "x": "→ "}, "→ "),
            ({"k": "decimal", "x": ""}, None),  # a counter's value is not in the snapshot
            ({"k": "none", "x": ""}, None),
        ]
        for marker, want in cases:
            self.assertEqual(domdump.marker_text(marker), want, marker)

    def test_hidden_element_lets_a_visible_child_show(self):
        body = el("body", el("div", el("p", text("Visible")), text("caché"), attrs={"id": "x"}, hid=1))
        self.assertEqual(short(page_nodes(body)), [(0, "View", "", ""), (1, "TextView", "Visible", "")])

    def test_focus_inside_a_modal_dialog_hides_the_rest(self):
        dialog = el("div", el("p", text("Choix")), attrs={"role": "dialog", "aria-modal": "true"}, mo=1)
        body = el("body", el("p", text("Dessous")), dialog)
        self.assertEqual(short(page_nodes(body)), [(0, "AlertDialog", "", ""), (1, "TextView", "Choix", "")])
        unmarked = el("body", el("p", text("Dessous")), dict(dialog, mo=0))
        self.assertEqual(len(page_nodes(unmarked)), 4)


class TextTest(unittest.TestCase):
    def test_text_only_children_are_joined_without_separator(self):
        gauge = el(
            "section",
            el("div", el("span", text("Place")), el("span", text("10 / 50")), display="flex"),
            el("span", text("Tient."), display="block"),
            attrs={"aria-label": "Place"},
        )
        self.assertEqual(short(page_nodes(el("body", gauge)))[1:], [(1, "View", "Place10 / 50Tient.", "")])

    def test_generic_element_holding_only_text_reads_as_a_textview(self):
        # A row of figures named by aria-label: its spans' texts joined, its own name shown nowhere
        stats = el(
            "div",
            el("span", el("span", text("3")), el("span", {"x": " ", "s": 1}, text("pommes"))),
            el("span", el("span", text("5")), el("span", {"x": " ", "s": 1}, text("poires"))),
            attrs={"id": "compte", "aria-label": "Compte"},
            display="flex",
        )
        self.assertEqual(short(page_nodes(el("body", stats)))[1:], [(1, "TextView", "3 pommes5 poires", "")])

    def test_rendered_space_at_the_edge_of_a_name_stays(self):
        # Owl writes "<span aria-hidden>💬</span> <t t-esc/>": the icon leaves the snapshot, its space stays
        header = el(
            "div",
            el("span", {"x": " ", "s": 1}, text("Rubrique")),
            attrs={"role": "button", "tabindex": "0"},
            fo=1,
            display="flex",
        )
        self.assertEqual(page_nodes(el("body", header))[1].text, " Rubrique")
        tail = el("button", el("span", text("Fin")), {"x": " ", "s": 1}, el("img", attrs={"alt": ""}, display="inline"))
        self.assertEqual(page_nodes(el("body", tail))[1].text, "Fin ")
        link = el("a", el("span", {"x": " ", "s": 1}, text("Lien")), attrs={"href": "#"})
        self.assertEqual(page_nodes(el("body", link))[1].content_desc, " Lien")
        # A text node's own edge whitespace is not known to render: it is trimmed
        plain = el("button", text(" Mot "))
        self.assertEqual(page_nodes(el("body", plain))[1].text, "Mot")

    def test_button_content_is_spaced_around_blocks(self):
        tile = el(
            "button",
            el("span", el("svg", display="inline"), display="block"),
            el("span", text("Libellé"), display="block"),
            el("span", text("Indice, en deux"), display="block"),
            el("b", text("!"), display="inline"),
            attrs={"aria-pressed": "false"},
        )
        found = page_nodes(el("body", tile))[1]
        self.assertEqual((found.text, found.content_desc), ("Libellé Indice, en deux !", ""))
        self.assertTrue(found.clickable)

    def test_names_from_attributes_go_to_content_desc(self):
        body = el(
            "body",
            el("button", text("⚙"), attrs={"aria-label": "Réglages"}),
            el("button", text("⋮"), attrs={"aria-label": "Menu", "aria-haspopup": "menu"}),
            el("button", text("Bouton")),
            el("a", el("span", text("Lien")), attrs={"href": "#"}),
            el("img", attrs={"alt": "Logo"}),
            el("ol", el("li", text("Étape")), attrs={"aria-label": "Étapes"}),
            el("div", attrs={"role": "dialog", "aria-labelledby": "t"}, lb="Titre"),
        )
        self.assertEqual(
            short(page_nodes(body))[1:],
            [
                (1, "Button", "", "Réglages"),
                (1, "Button", "⋮", ""),
                (1, "Button", "Bouton", ""),
                (1, "View", "", "Lien"),
                (2, "TextView", "Lien", ""),
                (1, "Image", "", "Logo"),
                (1, "ListView", "", ""),
                (2, "View", "Étape", ""),
                (1, "AlertDialog", "", "Titre"),
            ],
        )

    def test_fields_selects_and_boxes(self):
        body = el(
            "body",
            el("input", attrs={"type": "password"}, val="abc", fo=1),
            el("input", attrs={"type": "text", "aria-label": "Nom"}, val="Valeur"),
            el("select", attrs={"id": "choix"}, val="Option deux", fo=1),
            el("input", attrs={"type": "checkbox"}, chk=1, fo=1),
            el("div", text("Radio"), attrs={"role": "radio", "aria-checked": "true"}),
            el("button", text("Non"), dis=1),
        )
        nodes = page_nodes(body)
        self.assertEqual(
            short(nodes)[1:4],
            [(1, "EditText", "•••", ""), (1, "EditText", "Valeur", ""), (1, "View", "Option deux", "")],
        )
        self.assertTrue(nodes[1].clickable)
        self.assertEqual(nodes[3].resource_id, "choix")
        box, radio, off = nodes[4], nodes[5], nodes[6]
        self.assertTrue(box.checkable and box.checked)
        self.assertEqual((radio.class_name, radio.text, radio.checked), ("android.widget.RadioButton", "Radio", True))
        self.assertTrue(off.clickable)
        self.assertFalse(off.enabled)
        xml = domdump.dom_dump(snapshot(body), TEMPLATE)[0]
        self.assertIn('password="true"', xml)
        self.assertIn('NAF="true"', xml)  # the checkbox: clickable, no label of its own

    def test_button_holding_a_focusable_element_keeps_its_children(self):
        # A note row: <li role="button" aria-label> around its title and its delete <button>
        row = el(
            "li",
            el("p", text("Courses"), box=(56, 900, 1200, 1000)),
            el(
                "div",
                el(
                    "button",
                    el("img", attrs={"alt": ""}),
                    box=(1250, 900, 1386, 1000),
                    fo=1,
                    attrs={"aria-label": "Supprimer : Courses"},
                ),
                box=(1250, 900, 1386, 1000),
                ly=1,
            ),
            box=(56, 880, 1386, 1020),
            attrs={"role": "button", "tabindex": "0", "aria-label": "Ouvrir la note : Courses"},
            fo=1,
        )
        nodes = page_nodes(el("body", row))
        self.assertEqual(
            short(nodes)[1:],
            [
                (1, "Button", "", "Ouvrir la note : Courses"),
                (2, "TextView", "Courses", ""),
                (2, "View", "", ""),
                (3, "Button", "", "Supprimer : Courses"),
            ],
        )
        self.assertEqual(find_all(nodes, desc="Supprimer : Courses")[0].bounds, (1250, 900, 1386, 1000))
        plain = el("button", el("span", text("Seul"), display="block"), attrs={"role": "button"})
        self.assertEqual(short(page_nodes(el("body", plain)))[1:], [(1, "Button", "Seul", "")])

    def test_field_values_never_show_in_clear(self):
        # A password named into a link's content-desc, and a text input turned combobox
        link = el("a", el("input", attrs={"type": "password"}, val="hunter2"), attrs={"href": "#"})
        combo = el("input", attrs={"type": "text", "role": "combobox"}, val="s3cret-typo", fo=1)
        nodes = page_nodes(el("body", link, combo))
        self.assertEqual(nodes[1].content_desc, "•••••••")
        self.assertEqual((nodes[-1].class_name, nodes[-1].text), ("android.widget.EditText", "s3cret-typo"))
        xml = domdump.dom_dump(snapshot(el("body", link, combo)), TEMPLATE)[0]
        self.assertNotIn("hunter2", xml)
        self.assertNotIn("s3cret-typo", mask_fields(xml))

    def test_characters_xml_cannot_carry_are_left_out(self):
        body = el("body", el("p", text("a\x0bb\x00c\x1f"), attrs={"aria-label": "d\x07e"}))
        xml, nodes = domdump.dom_dump(snapshot(body), TEMPLATE)
        self.assertEqual((nodes[-1].text, nodes[-1].content_desc), ("abc", ""))
        self.assertEqual(parse_dump(xml)[-1].text, "abc")

    def test_redundant_label_leaves_only_its_box(self):
        body = el(
            "body",
            el("label", el("input", attrs={"type": "checkbox"}), text("Tâche"), display="flex"),
            el("label", el("input", attrs={"type": "checkbox"}), el("span", text("Serveur")), display="flex"),
        )
        self.assertEqual(
            short(page_nodes(body))[1:],
            [(1, "CheckBox", "", ""), (1, "View", "", ""), (2, "CheckBox", "", ""), (2, "TextView", "Serveur", "")],
        )

    def test_pseudo_content_and_whitespace(self):
        line = el("p", el("span", text("a")), {"x": " ", "s": 1}, el("span", text(" · "), text("b")))
        self.assertEqual(page_nodes(el("body", line))[1].text, "a · b")
        button = el("button", el("span", text("x"), display="inline"), {"x": " ", "s": 1}, el("span", text("y")))
        self.assertEqual(page_nodes(el("body", button))[1].text, "x y")
        # Owl writes "<t t-esc/> <span>…</span>": the space is a text node of its own
        record = el("p", text("Note"), {"x": " ", "s": 1}, el("span", text("(fr)")))
        self.assertEqual(page_nodes(el("body", record))[1].text, "Note (fr)")
        lead = el("p", {"x": " ", "s": 1}, el("span", text("a")), {"x": " ", "s": 1}, text("b"))
        self.assertEqual(page_nodes(el("body", lead))[1].text, "a b")


class BoundsTest(unittest.TestCase):
    VP = domdump.Viewport(0, 98, 1440, 2712, DPR)

    def test_viewport_clips_and_collapses(self):
        place = self.VP.place
        self.assertEqual(place(css(56, 900, 1386, 1000)), (56, 900, 1386, 1000))
        self.assertEqual(place(css(56, 2600, 1386, 2800)), (56, 2600, 1386, 2712))  # across the bottom
        self.assertEqual(place(css(56, 50, 1386, 200)), (56, 98, 1386, 200))  # across the top
        self.assertEqual(place(css(0, 30, 1274, 90)), (0, 98, 1274, 98))  # wholly above
        self.assertEqual(place(css(84, 2800, 1358, 2960)), (0, 0, 0, 0))  # wholly below
        self.assertEqual(place(css(0, 2709, 1440, 2709)), (0, 2709, 1440, 2709))  # empty, inside
        self.assertEqual(place(css(0, 2712, 1440, 2712)), (0, 2712, 1440, 2712))  # empty, on the bottom edge
        self.assertEqual(place(css(0, 2712, 1440, 2800)), (0, 0, 0, 0))  # starts on the bottom edge
        self.assertEqual(place("bad"), (0, 0, 0, 0))
        clipped = domdump.Viewport(0, 98, 1440, 2712, DPR, clipped=True)
        self.assertEqual(clipped.place(css(56, 900, 1386, 1000)), (0, 0, 0, 0))

    def test_scroll_containers_do_not_clip(self):
        page = el(
            "div", el("button", text("Sous la barre"), box=(56, 2432, 703, 2600)), box=(0, 98, 1440, 2394), sc=1, ly=1
        )
        nodes = page_nodes(el("body", page))
        self.assertTrue(nodes[1].scrollable)
        self.assertEqual(nodes[2].bounds, (56, 2432, 703, 2600))

    def test_nodes_scrolled_away_upward_stay_on_the_top_edge(self):
        # As in tests/fixtures/nfc_approach_written.xml: the tool's header, above, reads [x1,98][x2,98]
        overlay = el("div", el("p", text("Dessus"), box=(0, 400, 1440, 500)), attrs={"role": "dialog"}, pos="fixed")
        gone = el("div", el("h1", text("Titre"), box=(0, 20, 1440, 80)), box=(0, 10, 1440, 90))
        holder = el("div", overlay, box=(0, 10, 1440, 90), attrs={"id": "haut"})
        nodes = page_nodes(el("body", gone, holder, el("p", text("Là"), box=(0, 300, 1440, 380))))
        self.assertEqual(
            [(n.text, n.resource_id, n.bounds) for n in nodes],
            [
                ("", "", (0, 98, 1440, 2712)),
                ("Titre", "", (0, 98, 1440, 98)),
                ("", "haut", (0, 98, 1440, 98)),
                ("", "", (0, 98, 1440, 2712)),
                ("Dessus", "", (0, 400, 1440, 500)),
                ("Là", "", (0, 300, 1440, 380)),
            ],
        )

    def test_content_clipped_to_nothing_reads_zero_bounds(self):
        # A .sr-only live region (1 CSS px, clipped) and the closed drawer of a row (0 wide, overflow hidden)
        live = el("div", text("Synchronisé"), box=(0, 98, 3, 101), attrs={"aria-live": "polite"}, z=1, ly=1)
        drawer = el(
            "div",
            el("button", box=(1300, 900, 1440, 1000), attrs={"aria-label": "Supprimer : Courses"}, fo=1),
            el("div", el("p", text("Fixe"), box=(0, 500, 1440, 600)), pos="fixed", ly=1, box=(0, 500, 1440, 600)),
            box=(1300, 900, 1300, 1000),
            ly=1,
            z=1,
        )
        nodes = page_nodes(el("body", live, el("p", text("Courses"), box=(0, 900, 1200, 1000)), drawer))
        found = {n.label: n for n in nodes if n.label}
        self.assertEqual(found["Synchronisé"].bounds, (0, 0, 0, 0))
        self.assertFalse(found["Supprimer : Courses"].visible)
        self.assertEqual(found["Courses"].bounds, (0, 900, 1200, 1000))
        self.assertEqual(found["Fixe"].bounds, (0, 500, 1440, 600))  # a fixed box escapes the clip


class XmlTest(unittest.TestCase):
    def test_native_tree_kept_attributes_in_uiautomator_order(self):
        xml, nodes = domdump.dom_dump(snapshot(el("body", el("p", text("Bonjour")))), TEMPLATE)
        self.assertTrue(xml.startswith(domdump.XML_HEADER))
        self.assertEqual([n.resource_id for n in nodes[:2]], ["", "android:id/content"])
        outer, root, body, para = nodes[2:]
        self.assertEqual((outer.class_name, root.class_name), (domdump.WEBVIEW_CLASS, domdump.WEBVIEW_CLASS))
        self.assertEqual(root.bounds, (0, 98, 1440, 2712))
        self.assertTrue(root.focused)
        self.assertEqual((body.depth, para.depth, para.text, para.package), (4, 5, "Bonjour", PACKAGE))
        real = WRITTEN[WRITTEN.find("<node ") : WRITTEN.find(">", WRITTEN.find("<node "))]
        built = xml[xml.rfind("<node ") : xml.find(">", xml.rfind("<node "))]
        self.assertEqual(re.findall(r'(\S+?)="', built), re.findall(r'(\S+?)="', real))

    def test_size_mismatch_or_no_webview_gives_no_dump(self):
        self.assertIsNone(domdump.dom_dump(snapshot(el("body"), h=500), TEMPLATE))  # a keyboard resized the page
        self.assertIsNone(domdump.dom_dump(snapshot(el("body")), TEMPLATE.replace("android.webkit.WebView", "x.Y")))

    def test_trustworthy(self):
        self.assertTrue(domdump.trustworthy(snapshot(el("body"))))
        self.assertFalse(domdump.trustworthy(snapshot(el("body"), f=False)))  # a native dialog has the focus
        self.assertFalse(domdump.trustworthy(snapshot(el("body"), v="hidden")))
        self.assertFalse(domdump.trustworthy(snapshot(el("body"), mv=1)))  # a scroll or a transition under way
        self.assertFalse(domdump.trustworthy(snapshot(el("body"), tr=1)))  # a subtree cut at the depth limit
        self.assertFalse(domdump.trustworthy(None))

    def test_dom_dump_says_it_comes_from_the_dom(self):
        xml = domdump.dom_dump(snapshot(el("body")), TEMPLATE)[0]
        self.assertTrue(domdump.from_dom(xml))
        self.assertIn('<hierarchy rotation="0" source="dom">', xml)
        self.assertFalse(domdump.from_dom(TEMPLATE))
        self.assertFalse(domdump.from_dom(WRITTEN))
        self.assertFalse(domdump.from_dom(""))

    # The DOM methods and properties the expression may call: each one only reads.
    ALLOWED_CALLS = frozenset(
        (
            "replace toFixed toUpperCase toLowerCase closest getAttribute test trim parse has from includes "
            "startsWith keys getBoundingClientRect matches split map join getElementById push createRange "
            "selectNodeContents getClientRects hasFocus concat getAnimations some getComputedTiming stringify"
        ).split()
    )
    # Calls without a receiver: the expression's own arrow functions, keywords, read-only globals
    ALLOWED_BARE = frozenset(
        (
            "async if for catch Set Promise getComputedStyle getEventListeners parseFloat isFinite setTimeout ws num "
            "box cased "
            "pseudo layer scrolls nothing walk offsets moving"
        ).split()
    )
    # Local objects the expression builds and may assign to
    LOCAL_TARGETS = {"n", "a", "data"}

    def test_expression_only_reads(self):
        js = domdump.SNAPSHOT_EXPRESSION
        self.assertTrue(js.isascii())
        calls = set(re.findall(r"\.(\w+)\(", js))
        self.assertLessEqual(calls, self.ALLOWED_CALLS, calls - self.ALLOWED_CALLS)
        bare = set(re.findall(r"(?<![\w.])([A-Za-z_]\w*)\s*\(", js))
        self.assertLessEqual(bare, self.ALLOWED_BARE, bare - self.ALLOWED_BARE)
        targets = set(re.findall(r"(?<![\w.])(\w+)(?:\.\w+|\[[^\]]+\])+\s*(?:=(?!=)|\+=|-=|\+\+|--)", js))
        self.assertLessEqual(targets, self.LOCAL_TARGETS, targets - self.LOCAL_TARGETS)
        for write in ("innerHTML", "outerHTML", "dispatchEvent", "fetch(", "XMLHttpRequest", "localStorage", "eval("):
            self.assertNotIn(write, js)


def fixture_snapshot() -> dict:
    """The written approach overlay of nfc_approach_written.xml, over the tool screen, as the DOM holds it."""

    def phase(label: str, y: int) -> dict:
        return el(
            "li",
            el("span", text(label, (189, y + 10, 1000, y + 85)), display="block"),
            box=(140, y, 1302, y + 95),
            display="flex",
        )

    def item(label: str, x1: int, x2: int) -> dict:
        return el("li", el("p", text(label, (x1 + 120, 2516, x2 - 120, 2593))), box=(x1, 2460, x2, 2649))

    overlay = el(
        "div",
        el("header", box=(0, 98, 1440, 255)),
        el(
            "main",
            el(
                "div",
                el(
                    "h1",
                    text("Carte écrite et vérifiée", (262, 560, 1176, 675)),
                    box=(262, 560, 1176, 675),
                    attrs={"id": "nfc-approach-title"},
                ),
                el("p", text("Vous pouvez retirer la carte.", (192, 700, 1246, 777)), box=(192, 700, 1246, 777)),
                display="flex",
                box=(84, 500, 1358, 800),
            ),
            el(
                "ol",
                phase("Carte détectée · NTAG216, 868 octets", 1195),
                phase("Écriture sur la carte…", 1335),
                phase("Vérification par relecture", 1475),
                box=(84, 1139, 1358, 1626),
                attrs={"aria-label": "Progression", "aria-live": "polite"},
            ),
            el(
                "div",
                el(
                    "span",
                    el("span", text("Sur la carte", (133, 1766, 360, 1829)), display="block"),
                    el("span", text("Texte · UIA NFC 20260102-100000", (133, 1829, 976, 1906)), display="block"),
                    display="flex",
                ),
                el("span", text("50 o", (1211, 1801, 1305, 1867)), display="block"),
                display="flex",
                box=(84, 1740, 1358, 1930),
            ),
            el(
                "div",
                el("p", text("Carte écrite et vérifiée.", (133, 2088, 1309, 2160)), box=(133, 2088, 1309, 2160)),
                box=(84, 2046, 1358, 2200),
                attrs={"role": "status"},
            ),
            el(
                "div",
                el("button", text("Terminé"), box=(84, 2280, 1358, 2440), fo=1),
                el("button", text("Écrire une autre carte"), box=(84, 2480, 1358, 2640), fo=1),
                display="flex",
                box=(84, 2240, 1358, 2680),
            ),
            box=(0, 252, 1440, 2712),
            display="flex",
        ),
        attrs={"role": "dialog", "aria-modal": "true", "aria-labelledby": "nfc-approach-title"},
        lb="Carte écrite et vérifiée",
        pos="fixed",
        ly=1,
        sc=1,
        display="flex",
    )
    tool = el(
        "div",
        el("p", text("Carte écrite et vérifiée.", (56, 40, 1386, 90)), box=(56, 40, 1386, 90)),  # scrolled away
        overlay,
        box=(0, 98, 1440, 2394),
        attrs={"id": "options-nfc-component"},
        sc=1,
        ly=1,
    )
    navigation = el(
        "nav",
        el(
            "ul",
            item("Accueil", 63, 504),
            item("Services", 500, 941),
            item("Options", 938, 1379),
            box=(56, 2453, 1386, 2656),
            attrs={"id": "nav-list", "role": "list"},
        ),
        box=(0, 2390, 1440, 2712),
        attrs={"id": "nav", "aria-label": "Navigation principale"},
    )
    main = el(
        "main",
        el(
            "div",
            el("div", tool, attrs={"id": "content"}, box=(0, 98, 1440, 2394)),
            attrs={"id": "content-component"},
            box=(0, 98, 1440, 2394),
            ly=1,
        ),
        navigation,
        attrs={"id": "main"},
        display="grid",
    )
    return snapshot(el("body", main, el("div", attrs={"id": "video-player__wrapper"}, box=(0, 2709, 1440, 2709))))


def _elements(n: dict):
    """n and every element under it, in document order."""
    yield n
    for c in n.get("c", []):
        if "t" in c:
            yield from _elements(c)


def _attrs_of(n: dict) -> dict:
    return n.get("a") or {}


class ApproachFixtureTest(unittest.TestCase):
    """The approach overlay rebuilt from the DOM reads as the real dump does for the nfc helpers."""

    def setUp(self):
        self.real = parse_dump(WRITTEN)
        self.xml, self.dom = domdump.dom_dump(fixture_snapshot(), WRITTEN)

    def test_helpers_agree(self):
        for nodes in (self.real, self.dom):
            title = nfc.approach_title(nodes)
            self.assertEqual((title.text, title.resource_id), (nfc.APPROACH_WRITTEN_TITLE, "nfc-approach-title"))
            overlay = nfc.approach_overlay(nodes)
            self.assertEqual((overlay.class_name, overlay.bounds), ("android.app.AlertDialog", (0, 98, 1440, 2712)))
            self.assertEqual(nfc.approach_outcome(nodes), ("written", nfc.RESULT_WRITTEN))
            done = nfc.approach_button(nodes, nfc.APPROACH_DONE)
            self.assertEqual(done.bounds, (84, 2280, 1358, 2440))
            self.assertEqual(nfc.reach_band(nodes, done, 2390), (98, 2712))
            self.assertIsNone(nfc.approach_button(nodes, nfc.APPROACH_BACK))
            self.assertEqual(len([n for n in nodes if n.resource_id == "nav"]), 1)

    def test_overlay_scrolled_keeps_its_title(self):
        # The overlay scrolled 700 px to bring its buttons up: the title above the screen stays in the dump
        snap = fixture_snapshot()

        def shift(n: dict) -> None:
            if isinstance(n.get("r"), list):
                n["r"] = [n["r"][0], n["r"][1] - 700 / DPR, n["r"][2], n["r"][3]]
            for c in n.get("c", []):
                shift(c)

        overlay = next(n for n in _elements(snap["b"]) if _attrs_of(n).get("role") == "dialog")
        for c in overlay["c"]:
            shift(c)
        _xml, nodes = domdump.dom_dump(snap, WRITTEN)
        title = nfc.approach_title(nodes)
        self.assertIsNotNone(title)
        self.assertEqual((title.bounds[1], title.bounds[3]), (TOP, TOP))
        self.assertFalse(nfc.approach_gone(nodes))
        self.assertEqual(nfc.approach_overlay(nodes).class_name, "android.app.AlertDialog")
        self.assertEqual(nfc.approach_button(nodes, nfc.APPROACH_DONE).bounds, (84, 1580, 1358, 1740))

    def test_overlay_subtree_matches_node_for_node(self):
        real = nfc._subtree(self.real, nfc.approach_overlay(self.real))
        dom = nfc._subtree(self.dom, nfc.approach_overlay(self.dom))
        self.assertEqual(len(dom), 16)
        self.assertEqual(domdump.diff_dumps(real, dom), [])
        self.assertEqual([n.depth - real[0].depth for n in real], [n.depth - dom[0].depth for n in dom])

    def test_native_part_is_the_templates(self):
        webview_index = domdump.webview_node(self.real).index
        self.assertEqual(self.real[: webview_index + 1], self.dom[: webview_index + 1])


class DiffTest(unittest.TestCase):
    A = (
        "<hierarchy>"
        '<node text="Titre" class="android.widget.TextView" bounds="[0,0][100,50]" />'
        '<node text="OK" class="android.widget.Button" clickable="true" bounds="[0,60][100,120]" />'
        '<node text="Seul" class="android.widget.TextView" bounds="[0,130][100,150]" />'
        "</hierarchy>"
    )

    def test_same_dump_agrees(self):
        self.assertEqual(domdump.diff_dumps(parse_dump(self.A), parse_dump(self.A)), [])

    def test_differences_are_named(self):
        b = (
            self.A.replace("[0,0][100,50]", "[0,4][104,50]")  # within 6 px
            .replace('clickable="true" bounds="[0,60][100,120]"', 'clickable="false" bounds="[0,60][100,140]"')
            .replace('text="Seul"', 'text="Autre"')
        )
        lines = domdump.diff_dumps(parse_dump(self.A), parse_dump(b))
        self.assertEqual(len(lines), 2, lines)
        self.assertIn("clickable True ≠ False", lines[0])
        self.assertIn("bornes (0, 60, 100, 120) ≠ (0, 60, 100, 140)", lines[0])
        self.assertIn("text 'Seul' ≠ 'Autre'", lines[1])

    def test_missing_and_extra_nodes(self):
        fewer = self.A.replace('<node text="Titre" class="android.widget.TextView" bounds="[0,0][100,50]" />', "")
        self.assertEqual(len(domdump.diff_dumps(parse_dump(self.A), parse_dump(fewer))), 1)
        self.assertTrue(domdump.diff_dumps(parse_dump(fewer), parse_dump(self.A))[0].startswith("DOM seulement"))


class StubReader:
    """A DOM reader whose read() answers from a list; records the calls."""

    def __init__(self, *answers, connected=False, reply=None):
        self.answers = list(answers)
        self.reads = 0
        self.connected = connected
        self.reply = reply
        self.closed = False
        self.template = None

    def read(self):
        self.reads += 1
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    def evaluate(self, expression, timeout=5.0):
        return self.reply

    def may_answer(self):
        return True

    def note_uiautomator(self, xml, nodes):
        self.template = xml

    def close(self):
        self.closed = True


class FastPhone(RecordingDevice):
    """A Device with fast_dump on, a stub DOM reader, and uiautomator dumps that read TEMPLATE."""

    def __init__(self, reader):
        super().__init__()
        self.fast_dump = True
        self._dom = reader
        self.uiautomator_reads = 0

    def uiautomator_dump(self, retries=3):
        self.uiautomator_reads += 1
        self.last_xml = TEMPLATE
        return parse_dump(TEMPLATE)


class DeviceTest(unittest.TestCase):
    DOM = domdump.dom_dump(snapshot(el("body", el("p", text("Du DOM")))), TEMPLATE)

    def test_dom_answer_is_the_dump(self):
        d = FastPhone(StubReader(self.DOM))
        nodes = d.dump()
        self.assertEqual(nodes[-1].text, "Du DOM")
        self.assertEqual(d.last_xml, self.DOM[0])
        self.assertEqual(d.uiautomator_reads, 0)

    def test_every_other_answer_falls_back_to_uiautomator(self):
        for answer in (domdump.NEED_ORIGIN, None, RuntimeError("websocket")):
            d = FastPhone(StubReader(answer))
            self.assertEqual(d.dump()[-1].class_name, domdump.WEBVIEW_CLASS, answer)
            self.assertEqual((d.uiautomator_reads, d._dom.reads), (1, 1))

    def test_off_and_uiautomator_only_never_ask_the_dom(self):
        d = FastPhone(StubReader(self.DOM))
        d.fast_dump = False
        d.dump()
        d.fast_dump = True
        with d.uiautomator_only():
            d.dump()
        self.assertEqual((d.uiautomator_reads, d._dom.reads), (2, 0))

    def test_failure_evidence_is_a_uiautomator_dump(self):
        d = FastPhone(StubReader(self.DOM))
        with tempfile.TemporaryDirectory() as tmp:
            d.out_dir = Path(tmp)
            written = Device.save_failure(d, "etape")
            xml = [p for p in written if p.suffix == ".xml"][0].read_text(encoding="utf-8")
        self.assertEqual((d.uiautomator_reads, d._dom.reads), (1, 0))
        self.assertEqual(xml, TEMPLATE)

    def test_failure_evidence_never_names_a_dom_read_as_the_dump(self):
        # The fresh uiautomator dump fails: the DOM read the step saw keeps its own name
        class Failing(FastPhone):
            def uiautomator_dump(self, retries=3):
                raise domdump.AdbError("null root node")

        d = Failing(StubReader(self.DOM))
        d.dump()
        with tempfile.TemporaryDirectory() as tmp:
            d.out_dir = Path(tmp)
            written = Device.save_failure(d, "etape")
            names = [p.name for p in written if p.suffix == ".xml"]
            seen = Path(tmp, names[0]).read_text(encoding="utf-8")
        self.assertEqual(len(names), 1)
        self.assertTrue(names[0].endswith(LAST_SEEN_SUFFIX))
        self.assertIn('source="dom"', seen)
        # A uiautomator dump the step saw still stands in under the main name
        d = Failing(StubReader())
        d.last_xml = TEMPLATE
        with tempfile.TemporaryDirectory() as tmp:
            d.out_dir = Path(tmp)
            names = [p.name for p in Device.save_failure(d, "etape") if p.suffix == ".xml"]
        self.assertEqual(len(names), 1)
        self.assertFalse(names[0].endswith(LAST_SEEN_SUFFIX))

    def test_last_from_dom(self):
        d = FastPhone(StubReader(self.DOM))
        d.dump()
        self.assertTrue(d.last_from_dom)
        with d.uiautomator_only():
            d.dump()
        self.assertFalse(d.last_from_dom)

    def test_dom_read_waits_after_an_input(self):
        d = FastPhone(StubReader(self.DOM, self.DOM))
        with mock.patch("uia.device.time.sleep") as sleep:
            d.dump()
            sleep.assert_not_called()
            d.tap((10, 10))
            d.dump()
        self.assertEqual(sleep.call_count, 1)
        self.assertGreater(sleep.call_args[0][0], device_module.INPUT_SETTLE - 0.2)
        self.assertEqual(d.uiautomator_reads, 0)

    def test_failing_dom_read_turns_itself_off(self):
        failures = [RuntimeError("forme inattendue")] * device_module.DOM_FAILURES_MAX
        d = FastPhone(StubReader(None, *failures))
        said = []
        d.report = said.append
        for _ in range(device_module.DOM_FAILURES_MAX + 2):
            d.dump()
        self.assertFalse(d.fast_dump)
        self.assertEqual(d._dom.reads, device_module.DOM_FAILURES_MAX + 1)
        self.assertEqual(len(said), 1)
        self.assertIn("forme inattendue", said[0])
        # A page that cannot answer (None) is no failure of the reader
        d = FastPhone(StubReader(*([None] * 5)))
        for _ in range(5):
            d.dump()
        self.assertTrue(d.fast_dump)

    def test_a_new_device_never_reads_the_dom(self):
        d = RecordingDevice()
        self.assertFalse(d.fast_dump)
        self.assertIsNone(d.devtools_reply("1"))
        d.close()
        self.assertEqual(d.calls, [])

    def test_webview_reads_go_through_the_open_websocket(self):
        reply = {"id": 1, "result": {"result": {"type": "boolean", "value": True}}}
        d = FastPhone(StubReader(connected=True, reply=reply))
        self.assertIs(webview.checkbox_state(d, "Libellé"), True)
        self.assertEqual(d.calls, [])  # no pidof, no forward of its own
        d.close()
        self.assertTrue(d._dom.closed)

    def test_uiautomator_dump_gives_the_reader_its_template(self):
        class Dumping(RecordingDevice):
            def adb(self, *args, timeout=30, check=True):
                self.calls.append(args)
                if args[:3] == ("shell", "uiautomator", "dump"):
                    return b"UI hierchary dumped to: /sdcard/uia_dump.xml\n"
                if args[:2] == ("exec-out", "cat"):
                    return WRITTEN.encode()
                return b""

        d = Dumping()
        reader = d.dom_reader()
        d.uiautomator_dump()
        self.assertEqual((reader.template, reader.webview), (WRITTEN, (0, 98, 1440, 2712)))


class ReaderTest(unittest.TestCase):
    """DomReader against the fake DevTools endpoint: one forward for many reads, removed on close."""

    def reader(self, value, pid="4321\n", windows=WINDOWS_APP):
        fake = FakeDevTools(json.dumps(value) if isinstance(value, dict) else value)
        self.addCleanup(fake.close)
        d = AdbFake(fake.port, pid, windows)
        reader = domdump.DomReader(d)
        self.addCleanup(reader.close)
        return reader, d, fake

    def test_reads_through_one_forward_then_removes_it(self):
        reader, d, fake = self.reader(snapshot(el("body", el("p", text("Lu deux fois")))))
        self.assertIs(reader.read(), domdump.NEED_ORIGIN)  # no uiautomator dump yet
        reader.note_uiautomator(TEMPLATE, parse_dump(TEMPLATE))
        for _ in range(2):
            xml, nodes = reader.read()
            self.assertEqual(nodes[-1].text, "Lu deux fois")
        forwards = [c for c in d.calls if c[:2] == ("forward", "tcp:0")]
        self.assertEqual(len(forwards), 1)
        self.assertEqual([r["id"] for r in fake.requests], [1, 2, 3])
        self.assertEqual(fake.requests[0]["params"]["expression"], domdump.SNAPSHOT_EXPRESSION)
        reader.close()
        self.assertEqual(d.calls[-1], ("forward", "--remove", f"tcp:{fake.port}"))
        self.assertTrue(fake.closed.wait(5))
        self.assertFalse(reader.connected)

    def test_unfocused_page_is_none_and_keeps_the_connection(self):
        reader, d, _fake = self.reader(snapshot(el("body"), f=False))
        reader.note_uiautomator(TEMPLATE, parse_dump(TEMPLATE))
        self.assertIsNone(reader.read())
        self.assertTrue(reader.connected)

    def test_native_dialog_over_the_page_is_none_and_keeps_the_connection(self):
        # The page under a dialog of the app keeps document.hasFocus(): the focused window tells
        reader, d, _fake = self.reader(snapshot(el("body", el("p", text("Sous le dialogue")))), windows=WINDOWS_DIALOG)
        reader.note_uiautomator(TEMPLATE, parse_dump(TEMPLATE))
        self.assertIsNone(reader.read())
        self.assertTrue(reader.connected)
        self.assertIn(("shell", device_module.WINDOW_FOCUS_COMMAND), d.calls)

    def test_window_is_asked_only_after_a_trustworthy_snapshot(self):
        reader, d, _fake = self.reader(snapshot(el("body"), f=False))
        reader.note_uiautomator(TEMPLATE, parse_dump(TEMPLATE))
        self.assertIsNone(reader.read())
        self.assertNotIn(("shell", device_module.WINDOW_FOCUS_COMMAND), d.calls)

    def test_no_devtools_is_none_and_waits_before_trying_again(self):
        reader, d, _fake = self.reader(snapshot(el("body")), pid="999\n")  # release build: no socket
        self.assertIsNone(reader.read())
        calls = len(d.calls)
        self.assertIsNone(reader.read())
        self.assertEqual(len(d.calls), calls)
        self.assertFalse([c for c in d.calls if c[0] == "forward"])

    def test_running_app_without_devtools_is_announced_once(self):
        """A release build answers pidof but opens no DevTools socket: verbose says once that uiautomator reads."""
        reader, d, _fake = self.reader(snapshot(el("body")), pid="999\n")
        d.verbose = True
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertIsNone(reader.read())
            reader.retry_at = 0.0  # RETRY_CONNECT has passed
            self.assertIsNone(reader.read())
        self.assertEqual(out.getvalue().count("DevTools"), 1, out.getvalue())
        self.assertIn("uiautomator seul", out.getvalue())

    def test_app_not_running_is_not_announced(self):
        for verbose, pid in ((True, ""), (False, "999\n")):
            reader, d, _fake = self.reader(snapshot(el("body")), pid=pid)
            d.verbose = verbose
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertIsNone(reader.read())
            self.assertEqual(out.getvalue(), "", (verbose, pid))

    def test_snapshot_beyond_64_kib_reads_whole(self):
        long_text = "Longue conversation. " * 4000  # an 80 KiB reply: a frame of 64-bit length
        reader, _d, _fake = self.reader(snapshot(el("body", el("p", text(long_text)))))
        reader.note_uiautomator(TEMPLATE, parse_dump(TEMPLATE))
        self.assertEqual(reader.read()[1][-1].text, long_text.strip())

    def test_snapshot_asks_for_the_settled_promise(self):
        reader, _d, fake = self.reader(snapshot(el("body")))
        reader.snapshot()
        self.assertTrue(fake.requests[0]["params"]["awaitPromise"])
        self.assertTrue(fake.requests[0]["params"]["includeCommandLineAPI"])  # getEventListeners

    def test_held_back_reader_costs_no_wait(self):
        d = FastPhone(domdump.DomReader(RecordingDevice()))
        d._dom.retry_at = float("inf")  # a failed connection, held back
        d.tap((10, 10))
        with mock.patch("uia.device.time.sleep") as sleep:
            d.dump()
        sleep.assert_not_called()
        self.assertEqual(d.uiautomator_reads, 1)

    def test_failed_evaluate_holds_the_next_connection_back(self):
        reader, d, _fake = self.reader(snapshot(el("body", el("p", text("Lu")))))
        reader.note_uiautomator(TEMPLATE, parse_dump(TEMPLATE))
        self.assertEqual(reader.read()[1][-1].text, "Lu")

        def broken(_text):
            raise OSError("timed out")

        reader.ws.send_text = broken
        self.assertIsNone(reader.read())
        self.assertFalse(reader.connected)
        self.assertEqual(d.calls[-1][:2], ("forward", "--remove"))
        calls = len(d.calls)
        self.assertIsNone(reader.read())  # within RETRY_CONNECT: no pidof, no forward
        self.assertEqual(len(d.calls), calls)
        reader.retry_at = 0.0  # RETRY_CONNECT has passed
        reader.note_uiautomator(TEMPLATE, parse_dump(TEMPLATE))
        self.assertEqual(reader.read()[1][-1].text, "Lu")
        self.assertEqual(len([c for c in d.calls if c[:2] == ("forward", "tcp:0")]), 2)

    def test_old_template_asks_for_a_fresh_uiautomator_dump(self):
        reader, _d, _fake = self.reader(snapshot(el("body")))
        reader.note_uiautomator(TEMPLATE, parse_dump(TEMPLATE))
        self.assertIsNotNone(reader.read())
        reader.template_at -= domdump.TEMPLATE_MAX_AGE + 1
        self.assertIs(reader.read(), domdump.NEED_ORIGIN)

    def test_first_served_read_is_announced_once(self):
        reader, d, _fake = self.reader(snapshot(el("body")))
        d.verbose = True
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            reader.read()  # NEED_ORIGIN: nothing served yet
            self.assertNotIn("⚡", out.getvalue())
            reader.note_uiautomator(TEMPLATE, parse_dump(TEMPLATE))
            reader.read()
            reader.read()
        self.assertEqual(out.getvalue().count("⚡"), 1)

    def test_unreachable_port_removes_the_forward(self):
        closed = socket.create_server(("127.0.0.1", 0))
        port = closed.getsockname()[1]
        closed.close()
        d = AdbFake(port)
        reader = domdump.DomReader(d)
        self.assertIsNone(reader.snapshot())
        self.assertEqual(d.calls[-1], ("forward", "--remove", f"tcp:{port}"))
        self.assertIsNone(reader.port)


class WindowFocusTest(unittest.TestCase):
    """base_window_focused: only the app's activity window (BASE_APPLICATION) lets the DOM answer."""

    def test_app_activity_window(self):
        self.assertTrue(device_module.base_window_focused(WINDOWS_APP, PACKAGE))

    def test_native_dialog_of_the_app(self):
        self.assertFalse(device_module.base_window_focused(WINDOWS_DIALOG, PACKAGE))

    def test_other_window_or_nothing(self):
        other = WINDOWS_APP.replace(
            "mCurrentFocus=Window{f731ee5 u0 ca.erplibre.home/ca.erplibre.home.MainActivity}",
            "mCurrentFocus=Window{32a9cfd u0 com.example.launcher/com.example.launcher.Home}",
        )
        shade = WINDOWS_APP.replace(
            "mCurrentFocus=Window{f731ee5 u0 ca.erplibre.home/ca.erplibre.home.MainActivity}",
            "mCurrentFocus=Window{6198790 u0 NotificationShade}",
        )
        none = WINDOWS_APP.replace(
            "mCurrentFocus=Window{f731ee5 u0 ca.erplibre.home/ca.erplibre.home.MainActivity}", "mCurrentFocus=null"
        )
        for out in (other, shade, none, "", "dumpsys: not found"):
            self.assertFalse(device_module.base_window_focused(out, PACKAGE), out[:60])

    def test_focused_window_without_its_type(self):
        cut = WINDOWS_APP.split("  Window #9")[0]
        self.assertFalse(device_module.base_window_focused(cut, PACKAGE))

    def test_device_asks_in_one_shell_command(self):
        d = AdbFake(0)
        self.assertTrue(d.app_window_focused())
        self.assertEqual(d.calls, [("shell", device_module.WINDOW_FOCUS_COMMAND)])
        d.windows = WINDOWS_DIALOG
        self.assertFalse(d.app_window_focused())


class CompareTest(unittest.TestCase):
    def test_compare_reads_both_ways(self):
        snap = snapshot(el("body", el("p", text("Pareil"))))
        same = domdump.dom_dump(snap, TEMPLATE)[0]

        class Reader(StubReader):
            def snapshot(self):
                return snap

        class Phone(FastPhone):
            def uiautomator_dump(self, retries=3):
                self.last_xml = same
                self._dom.note_uiautomator(same, None)
                return parse_dump(same)

        ui_xml, dom_xml, lines = domdump.compare(Phone(Reader()))
        self.assertEqual((ui_xml, lines), (same, []))
        self.assertIsNotNone(dom_xml)
        hidden = dict(snap, f=False)
        Reader.snapshot = lambda self: hidden
        ui_xml, dom_xml, lines = domdump.compare(Phone(Reader()))
        self.assertIsNone(dom_xml)
        self.assertIn("hasFocus=False", lines[0])

    def test_compare_never_recovers_an_unreadable_window(self):
        class NullRoot(RecordingDevice):
            def adb(self, *args, timeout=30, check=True):
                self.calls.append(args)
                if args[:3] == ("shell", "uiautomator", "dump"):
                    return b"ERROR: null root node returned by UiTestAutomationBridge.\n"
                return b""

        d = NullRoot()
        with mock.patch("uia.device.time.sleep"), self.assertRaises(domdump.AdbError):
            domdump.compare(d)
        self.assertTrue(d.recover_unreadable)  # restored
        touched = [
            c for c in d.calls if c[:2] == ("shell", "input") or "monkey" in c or c[:3] == ("shell", "am", "start")
        ]
        self.assertEqual(touched, [])

    def test_unparsable_dom_dump_is_a_reason(self):
        snap = snapshot(el("body"))

        class Reader(StubReader):
            def snapshot(self):
                return snap

        class Phone(FastPhone):
            def uiautomator_dump(self, retries=3):
                self.last_xml = TEMPLATE
                self._dom.note_uiautomator(TEMPLATE, None)
                return parse_dump(TEMPLATE)

        with mock.patch.object(domdump, "dom_dump", side_effect=domdump.ET.ParseError("not well-formed")):
            _ui, dom_xml, lines = domdump.compare(Phone(Reader()))
        self.assertIsNone(dom_xml)
        self.assertIn("not well-formed", lines[0])

    def test_run_option_prints_and_saves(self):
        d = RecordingDevice()
        with tempfile.TemporaryDirectory() as tmp:
            d.out_dir = Path(tmp)
            for answer, code in (
                (("<u/>", "<d/>", []), 0),
                (("<u/>", "<d/>", ["≠ x"]), 1),
                (("<u/>", None, ["DOM illisible"]), 2),
            ):
                out = io.StringIO()
                with mock.patch.object(domdump, "compare", lambda device, a=answer: a), contextlib.redirect_stdout(out):
                    self.assertEqual(run.compare_dump(d), code)
                self.assertIn("_compare_uiautomator.xml", out.getvalue())
            self.assertTrue(list(Path(tmp).glob("*_compare_dom.xml")))
        self.assertEqual(d.calls, [])


class ConfigTest(unittest.TestCase):
    def test_fast_dump_key(self):
        self.assertIn("UIA_FAST_DUMP", KNOWN_KEYS)
        self.assertTrue(fast_dump_enabled({}))  # on by default
        for on in ("", " ", "1", "true", " Oui ", "YES", "on"):
            self.assertTrue(fast_dump_enabled({"UIA_FAST_DUMP": on}), on)
        for off in ("0", "false", "No", "Non", " off ", "Faux"):
            self.assertFalse(fast_dump_enabled({"UIA_FAST_DUMP": off}), off)

    def test_unrecognised_fast_dump_value_is_said(self):
        """A value that reads neither as on nor as off leaves the DOM read on and says so, once."""
        for value, said in (("faux", False), ("vrai", False), ("0", False), ("disabled", True), ("n", True)):
            out = io.StringIO()
            with (
                mock.patch.object(run, "Device", lambda serial=None: RecordingDevice()),
                mock.patch.object(run, "load_config", lambda v=value: {"_path": "", "UIA_FAST_DUMP": v}),
                mock.patch.object(run, "run_device", lambda device, args, config: 0),
                contextlib.redirect_stderr(out),
            ):
                self.assertEqual(run.main([]), 0)
            self.assertEqual(out.getvalue().count("UIA_FAST_DUMP"), 1 if said else 0, (value, out.getvalue()))
            if said:
                self.assertIn("non reconnu", out.getvalue())

    def test_run_main_sets_fast_dump_from_the_config(self):
        """run.main turns the DOM read on unless UIA_FAST_DUMP says off."""
        for config, expected in (({"_path": ""}, True), ({"_path": "", "UIA_FAST_DUMP": "0"}, False)):
            built: list[RecordingDevice] = []

            def make(serial=None):
                built.append(RecordingDevice())
                return built[-1]

            with (
                mock.patch.object(run, "Device", make),
                mock.patch.object(run, "load_config", lambda: dict(config)),
                mock.patch.object(run, "run_device", lambda device, args, config: 0),
            ):
                self.assertEqual(run.main([]), 0)
            self.assertEqual(len(built), 1)
            self.assertIs(built[0].fast_dump, expected, config)
            self.assertEqual(built[0].calls, [])


if __name__ == "__main__":
    unittest.main()
