"""Offline tests of the Apparence scenario (graphic) and its helpers: no phone, no adb.

The labels are checked against the app's sources (src/i18n/fr.ts and the
picker's THEME_OPTIONS), so a renamed theme or font fails here before a
run. The dumps are invented screens shaped like the open section: a
theme button exposing its label alone or behind its icon, a reading font
exposing its label and its hint, with or without a space.
"""

from __future__ import annotations

import os
import re
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import dump, node

from scenarios import DEFAULT, SCENARIOS
from scenarios import graphic as scenario
from uia import graphic
from uia.errors import ScenarioSkipped, UiError
from uia.nodes import parse_dump

SRC = ROOT.parent / "src"
BUTTON = "android.widget.Button"


def fr_strings() -> dict[str, str]:
    """The key → text pairs of src/i18n/fr.ts written on one line."""
    text = (SRC / "i18n" / "fr.ts").read_text(encoding="utf-8")
    return {k: v for k, v in re.findall(r'^\s*"([\w.]+)":\s*"((?:[^"\\]|\\.)*)",', text, re.MULTILINE)}


def radio(label: str, checked: bool = False) -> str:
    flag = "true" if checked else "false"
    return node(cls=BUTTON, text=label, extra=f'checkable="true" checked="{flag}"')


def section(theme: str = "Nuit", font: str = "Sans", hint_space: str = " ") -> list:
    """The open section, theme and font checked by label; a reading font's hint after hint_space."""
    themes = [radio(label, label == theme) for _icon, label in graphic.THEMES.values()]
    fonts = []
    for key, label in graphic.FONTS.items():
        hint = graphic.FONT_HINTS.get(key)
        fonts.append(radio(label + (hint_space + hint if hint else ""), label == font))
    return parse_dump(dump(node(text="Apparence"), *themes, *fonts))


class LabelsTest(unittest.TestCase):
    def test_labels_are_the_app_texts(self):
        fr = fr_strings()
        self.assertEqual(graphic.HEADER, fr["button.appearance"])
        self.assertEqual(graphic.THEME_GROUP, fr["label.theme"])
        self.assertEqual(graphic.FONT_GROUP, fr["label.font"])
        for key, (_icon, label) in graphic.THEMES.items():
            self.assertEqual(label, fr["color_theme." + key.replace("-", "_")], key)
        for key, label in graphic.FONTS.items():
            self.assertEqual(label, fr["font." + key], key)
        for key, hint in graphic.FONT_HINTS.items():
            self.assertEqual(hint, fr["font_hint." + key], key)

    def test_themes_in_the_picker_order_with_its_icons(self):
        src = (SRC / "components/options/graphic/options_graphic_component.ts").read_text(encoding="utf-8")
        found = re.findall(r'\{ key: "([\w-]+)",\s*label: COLOR_THEME_LABELS[^,]*,\s*icon: "([^"]+)"', src)
        self.assertEqual([(k, i) for k, (i, _l) in graphic.THEMES.items()], found)

    def test_fonts_in_the_picker_order(self):
        src = (SRC / "models/graphicPrefs.ts").read_text(encoding="utf-8")
        labels = src[src.index("export const FONT_LABELS") :]
        labels = labels[: labels.index("} as Record")]
        self.assertEqual(list(graphic.FONTS), re.findall(r"get (\w+)\(\)", labels))

    def test_new_choices_are_known(self):
        self.assertTrue(set(graphic.NEW_THEMES) <= set(graphic.THEMES))
        self.assertEqual(set(graphic.NEW_FONTS), set(graphic.FONT_HINTS))


class ReadTest(unittest.TestCase):
    def test_a_label_never_matches_a_longer_one(self):
        nodes = section()
        self.assertEqual(graphic.find_choice(nodes, "Clair").label, "Clair")
        self.assertEqual(graphic.find_choice(nodes, "Clair contraste élevé").label, "Clair contraste élevé")
        self.assertIsNone(graphic.find_choice(nodes, "Clair contraste"))

    def test_a_leading_icon_is_ignored(self):
        nodes = parse_dump(dump(radio("🌑 Noir OLED", True), radio("☀️Clair")))
        self.assertEqual(graphic.find_choice(nodes, "Noir OLED").label, "🌑 Noir OLED")
        self.assertEqual(graphic.find_choice(nodes, "Clair").label, "☀️Clair")

    def test_a_reading_font_with_its_hint_spaced_or_not(self):
        for space in (" ", ""):
            nodes = section(hint_space=space)
            self.assertIsNotNone(graphic.find_choice(nodes, "OpenDyslexic", "Dyslexie"), repr(space))
            self.assertEqual(graphic.missing_choices(nodes, graphic.font_choices()), [])

    def test_every_choice_shown(self):
        nodes = section()
        self.assertEqual(graphic.missing_choices(nodes, graphic.theme_choices()), [])
        self.assertEqual(graphic.missing_choices(nodes, graphic.font_choices()), [])

    def test_a_missing_choice_is_named(self):
        nodes = parse_dump(dump(*[radio(label) for _i, label in graphic.THEMES.values() if label != "Sépia"]))
        self.assertEqual(graphic.missing_choices(nodes, graphic.theme_choices()), ["light-sepia"])

    def test_checked_choice(self):
        nodes = section(theme="Bleu nuit", font="Lexend")
        self.assertEqual(graphic.checked_key(nodes, graphic.theme_choices()), "dark-navy")
        self.assertEqual(graphic.checked_key(nodes, graphic.font_choices()), "lexend")

    def test_no_checked_state_reads_none(self):
        nodes = section(theme="?", font="?")
        self.assertIsNone(graphic.checked_key(nodes, graphic.theme_choices()))
        both = parse_dump(dump(radio("Nuit", True), radio("Clair", True)))
        self.assertIsNone(graphic.checked_key(both, graphic.theme_choices()))

    def test_dom_text_of_a_theme(self):
        self.assertEqual(graphic.theme_dom_text("dark-oled"), "🌑Noir OLED")

    def test_dom_read_when_the_dump_has_no_state(self):
        nodes = section(theme="?", font="?")
        with mock.patch.object(
            graphic.webview, "choice_index", return_value=list(graphic.THEMES).index("light-sepia")
        ) as ci:
            self.assertEqual(graphic.read_theme(object(), nodes), "light-sepia")
        self.assertEqual(ci.call_args.args[1], "Thème")
        self.assertIn("📜Sépia", ci.call_args.args[2])
        with mock.patch.object(graphic.webview, "choice_index", return_value=None):
            self.assertIsNone(graphic.read_font(object(), nodes))


class FakeContext:
    def __init__(self):
        self.device = object()
        self.lines: list[str] = []

    def log(self, line):
        self.lines.append(line)


class ScenarioTest(unittest.TestCase):
    def test_registered_last_and_run_by_default(self):
        self.assertEqual(list(SCENARIOS)[-1], "graphic")
        self.assertIn("graphic", DEFAULT)
        self.assertEqual(scenario.CHECKS, ("choix_listes", "themes_nouveaux", "polices_nouvelles", "choix_remis"))
        self.assertEqual(len(scenario.TITLE), 2)

    def test_start_read_and_kept(self):
        ctx = FakeContext()
        run = scenario.GraphicRun(ctx)
        with mock.patch.object(graphic, "open_section", return_value=section(theme="Sépia", font="Mono")):
            run.lists_choices()
        self.assertEqual((run.theme, run.font), ("light-sepia", "mono"))

    def test_unreadable_start_fails_and_switches_are_skipped(self):
        ctx = FakeContext()
        run = scenario.GraphicRun(ctx)
        with (
            mock.patch.object(graphic, "open_section", return_value=section(theme="?", font="?")),
            mock.patch.object(graphic.webview, "choice_index", return_value=None),
            self.assertRaises(UiError),
        ):
            run.lists_choices()
        with mock.patch.object(graphic, "choose_theme") as choose:
            for step in (run.new_themes, run.new_fonts, run.choice_put_back):
                with self.assertRaises(ScenarioSkipped):
                    step()
            choose.assert_not_called()

    def test_switches_put_the_start_back_even_on_failure(self):
        ctx = FakeContext()
        run = scenario.GraphicRun(ctx)
        run.theme, run.font = "dark", "sans"
        chosen: list[str] = []
        opened = iter([section(), section(theme="Sépia")])

        def choose_theme(_d, key):
            chosen.append(key)
            if key == "light-contrast":
                raise UiError("« Clair contraste élevé » ne se coche pas")
            return section(theme=graphic.THEMES[key][1])

        with (
            mock.patch.object(graphic, "open_section", side_effect=lambda d: next(opened)),
            mock.patch.object(graphic, "choose_theme", side_effect=choose_theme),
            mock.patch.object(graphic, "choose_font") as choose_font,
            mock.patch.object(scenario.GraphicRun, "_shot"),
            self.assertRaises(UiError),
        ):
            run.new_themes()
        self.assertEqual(chosen, ["light-sepia", "light-contrast", "dark"])
        choose_font.assert_not_called()


if __name__ == "__main__":
    unittest.main()
