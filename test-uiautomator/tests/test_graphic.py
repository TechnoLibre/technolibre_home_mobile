"""Offline tests of the Apparence scenario (graphic) and its helpers: no phone, no adb.

The labels are checked against the app's sources (src/i18n/fr.ts and the
picker's THEME_OPTIONS), so a renamed theme or font fails here before a
run. The dumps are invented screens shaped like the open section: a
theme button exposing its label alone or behind its icon, the seven
accents each by its label, « Personnalisée » once a custom colour exists,
« Choisir une couleur personnalisée », and, the wheel open, its hex field;
a reading font its label and its hint, with or without a space.
"""

from __future__ import annotations

import contextlib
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


def section(
    theme: str = "Nuit",
    font: str = "Sans",
    hint_space: str = " ",
    accent: str = "Celle du thème",
    custom: str | None = None,
    wheel: str | None = None,
) -> list:
    """The open section, theme, accent and font checked by label; a reading font's hint after hint_space.

    custom, six hex digits, adds « Personnalisée » after the presets;
    wheel adds the open sheet's hex field reading it.
    """
    themes = [radio(label, label == theme) for _icon, label in graphic.THEMES.values()]
    keys = list(graphic.PRESETS) + (["custom"] if custom else [])
    # « Personnalisée » reads its colour's name after it, as the app writes it.
    accents = [radio(graphic.ACCENTS[k] + (" violet" if k == "custom" else ""), graphic.ACCENTS[k] == accent) for k in keys]
    accents.append(node(cls=BUTTON, text=graphic.WHEEL_OPEN))
    fonts = []
    for key, label in graphic.FONTS.items():
        hint = graphic.FONT_HINTS.get(key)
        fonts.append(radio(label + (hint_space + hint if hint else ""), label == font))
    sheet = []
    if wheel is not None:
        sheet = [
            node(text="Couleur personnalisée"),
            node(cls="android.widget.EditText", rid=graphic.HEX_ID, text="#" + wheel),
            node(cls=BUTTON, text=graphic.WHEEL_CANCEL),
            node(cls=BUTTON, text=graphic.WHEEL_APPLY),
        ]
    return parse_dump(dump(node(text="Apparence"), *themes, *accents, *fonts, *sheet))


class Phone:
    """The section as a phone keeps it: the theme, one accent for every theme, the custom colour, the font."""

    def __init__(self, theme: str, font: str, accent: str, custom: str | None = None):
        self.theme, self.font, self.accent, self.custom = theme, font, accent, custom
        self.touches: list[str] = []

    def nodes(self) -> list:
        return section(
            theme=graphic.THEMES[self.theme][1],
            font=graphic.FONTS[self.font],
            accent=graphic.ACCENTS[self.accent],
            custom=self.custom,
        )

    def open_section(self, _d):
        return self.nodes()

    def choose_theme(self, _d, key):
        self.touches.append(key)
        self.theme = key
        return self.nodes()

    def choose_accent(self, _d, key):
        self.touches.append("accent:" + key)
        self.accent = key
        return self.nodes()

    def apply_custom(self, _d, hex6):
        self.touches.append("custom:" + hex6)
        self.custom, self.accent = hex6, "custom"
        return self.nodes()

    def choose_font(self, _d, key):
        self.touches.append("font:" + key)
        self.font = key
        return self.nodes()

    def patches(self):
        """The patches routing graphic's phone calls here, screenshots off."""
        return [
            mock.patch.object(graphic, name, side_effect=getattr(self, name))
            for name in ("open_section", "choose_theme", "choose_accent", "apply_custom", "choose_font")
        ] + [mock.patch.object(scenario.GraphicRun, "_shot")]


class LabelsTest(unittest.TestCase):
    def test_labels_are_the_app_texts(self):
        fr = fr_strings()
        self.assertEqual(graphic.HEADER, fr["button.appearance"])
        self.assertEqual(graphic.THEME_GROUP, fr["label.theme"])
        self.assertEqual(graphic.FONT_GROUP, fr["label.font"])
        self.assertEqual(graphic.ACCENT_GROUP, fr["label.accent"])
        self.assertEqual(graphic.WHEEL_OPEN, fr["accent.choose_custom"])
        self.assertEqual(graphic.WHEEL_APPLY, fr["accent_wheel.apply"])
        self.assertEqual(graphic.WHEEL_CANCEL, fr["button.cancel"])
        for key, label in graphic.ACCENTS.items():
            self.assertEqual(label, fr["accent." + key], key)
        for key, (_icon, label) in graphic.THEMES.items():
            self.assertEqual(label, fr["color_theme." + key.replace("-", "_")], key)
        for key, label in graphic.FONTS.items():
            self.assertEqual(label, fr["font." + key], key)
        for key, hint in graphic.FONT_HINTS.items():
            self.assertEqual(hint, fr["font_hint." + key], key)
        hues = {k: v for k, v in fr.items() if k.startswith("hue.") and k != "hue.none"}
        self.assertEqual(set(graphic.COLOUR_NAMES), set(hues.values()))

    def test_themes_in_the_picker_order_with_its_icons(self):
        src = (SRC / "components/options/graphic/options_graphic_component.ts").read_text(encoding="utf-8")
        found = re.findall(r'\{ key: "([\w-]+)",\s*label: COLOR_THEME_LABELS[^,]*,\s*icon: "([^"]+)"', src)
        self.assertEqual([(k, i) for k, (i, _l) in graphic.THEMES.items()], found)

    def test_fonts_in_the_picker_order(self):
        src = (SRC / "models/graphicPrefs.ts").read_text(encoding="utf-8")
        labels = src[src.index("export const FONT_LABELS") :]
        labels = labels[: labels.index("} as Record")]
        self.assertEqual(list(graphic.FONTS), re.findall(r"get (\w+)\(\)", labels))

    def test_hex_field_id_is_the_sheets(self):
        src = (SRC / "components/options/graphic/accent_wheel_sheet_component.ts").read_text(encoding="utf-8")
        self.assertIn(f'<input id="{graphic.HEX_ID}"', src)

    def test_accents_in_the_picker_order(self):
        src = (SRC / "models/graphicPrefs.ts").read_text(encoding="utf-8")
        labels = src[src.index("export const ACCENT_LABELS") :]
        labels = labels[: labels.index("} as Record")]
        self.assertEqual(list(graphic.ACCENTS), re.findall(r"get (\w+)\(\)", labels))

    def test_new_choices_are_known(self):
        self.assertTrue(set(graphic.NEW_THEMES) <= set(graphic.THEMES))
        self.assertEqual(set(graphic.NEW_FONTS), set(graphic.FONT_HINTS))
        self.assertEqual(set(graphic.ACCENTS_TRIED), set(graphic.ACCENTS) - {"theme", "custom"})
        self.assertEqual(graphic.PRESETS, ("theme", "green", "blue", "violet", "pink", "orange", "teal"))
        for colour in graphic.CUSTOM_TRIED:
            self.assertRegex(colour, r"^[0-9a-f]{6}$")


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

    def test_accent_read_checked_with_no_touch(self):
        nodes = section(theme="Bleu nuit", accent="Bleu")
        self.assertEqual(graphic.missing_choices(nodes, graphic.accent_choices(graphic.PRESETS)), [])
        self.assertIsNone(graphic.find_choice(nodes, "Personnalisée"))
        with mock.patch.object(graphic.webview, "choice_index") as ci:
            self.assertEqual(graphic.read_accent(object(), nodes), "blue")
        ci.assert_not_called()
        custom = section(accent="Personnalisée", custom="2f8f6b")
        self.assertEqual(graphic.read_accent(object(), custom), "custom")
        # The wheel's button never reads as the « Personnalisée » choice.
        self.assertEqual(graphic.find_choice(custom, *graphic.accent_choices()["custom"]).label, "Personnalisée violet")

    def test_accent_dom_read_by_its_label(self):
        nodes = section(accent="?")
        with mock.patch.object(graphic.webview, "choice_index", return_value=list(graphic.ACCENTS).index("teal")) as ci:
            self.assertEqual(graphic.read_accent(object(), nodes), "teal")
        self.assertEqual(ci.call_args.args[1], "Couleur d'accent")
        self.assertEqual(ci.call_args.args[2], list(graphic.ACCENTS.values()))

    def test_hex_shown(self):
        self.assertIsNone(graphic.hex_shown(section()))
        self.assertFalse(graphic.wheel_open(section()))
        self.assertEqual(graphic.hex_shown(section(wheel="2F8F6B")), "2f8f6b")
        self.assertTrue(graphic.wheel_open(section(wheel="2f8f6b")))

    def test_custom_to_try_skips_the_users(self):
        self.assertEqual(graphic.custom_to_try(None), "7b3fa0")
        self.assertEqual(graphic.custom_to_try("7b3fa0"), "2f8f6b")

    def test_read_custom_touches_nothing_without_personnalisee(self):
        d = mock.Mock()
        with mock.patch.object(graphic.app, "tap_in_view") as tap:
            self.assertIsNone(graphic.read_custom(d, section()))
        tap.assert_not_called()

    def test_read_custom_reads_the_field_then_cancels(self):
        d = mock.Mock()
        d.dump.side_effect = [section(custom="2f8f6b", wheel="2f8f6b"), section(custom="2f8f6b")]
        with mock.patch.object(graphic.app, "tap_in_view") as tap:
            self.assertEqual(graphic.read_custom(d, section(custom="2f8f6b")), "2f8f6b")
        touched = [c.kwargs["regex"].pattern for c in tap.call_args_list]
        self.assertEqual(len(touched), 2)
        self.assertRegex(graphic.WHEEL_OPEN, touched[0])
        self.assertRegex("Annuler", touched[1])
        self.assertNotRegex("Appliquer", touched[1])

    def test_apply_custom_types_the_colour_and_applies(self):
        d = mock.Mock()
        d.dump.side_effect = [
            section(wheel="31d53d"),
            section(accent="Personnalisée", custom="7b3fa0"),
            section(accent="Personnalisée", custom="7b3fa0"),
        ]
        field = mock.Mock(text="#31d53d")
        with mock.patch.object(graphic.app, "tap_in_view", side_effect=[None, field, None]) as tap:
            nodes = graphic.apply_custom(d, "7b3fa0")
        self.assertEqual(graphic.read_accent(d, nodes), "custom")
        self.assertEqual(tap.call_args_list[1].kwargs, {"resource_id": graphic.HEX_ID})
        self.assertRegex("Appliquer", tap.call_args_list[2].kwargs["regex"])
        d.clear_focused.assert_called_once_with(len("#31d53d"))
        d.type_checked.assert_called_once_with("7b3fa0", {"resource_id": graphic.HEX_ID})
        d.hide_keyboard.assert_called_once()

    def test_choose_accent_waits_for_it_checked(self):
        d = mock.Mock()
        d.dump.side_effect = [section(accent="Rose"), section(accent="Vert")]
        with mock.patch.object(graphic.app, "tap_in_view") as tap:
            self.assertEqual(graphic.read_accent(d, graphic.choose_accent(d, "green")), "green")
        touched = [c.kwargs["regex"] for c in tap.call_args_list]
        self.assertEqual(len(touched), 1)
        self.assertRegex("Vert", touched[0])
        self.assertNotRegex("Rose", touched[0])

    def test_custom_read_with_its_colour_name(self):
        """« Personnalisée » reads its colour after it; a longer label is still another choice."""
        nodes = section(accent="Personnalisée", custom="7b3fa0")
        self.assertEqual(graphic.checked_key(nodes, graphic.accent_choices()), "custom")
        for space in (" ", ""):
            nodes = parse_dump(dump(radio(f"Personnalisée{space}gris", True)))
            self.assertEqual(graphic.checked_key(nodes, graphic.accent_choices()), "custom", repr(space))
        self.assertIsNone(graphic.find_choice(parse_dump(dump(radio("Personnalisée olive"))), *graphic.accent_choices()["custom"]))

    def test_choose_accent_touches_custom_by_its_name_and_colour(self):
        d = mock.Mock()
        d.dump.side_effect = [section(accent="Personnalisée", custom="7b3fa0")]
        with mock.patch.object(graphic.app, "tap_in_view") as tap:
            self.assertEqual(graphic.read_accent(d, graphic.choose_accent(d, "custom")), "custom")
        self.assertRegex("Personnalisée violet", tap.call_args.kwargs["regex"])
        self.assertNotRegex("Choisir une couleur personnalisée", tap.call_args.kwargs["regex"])

    def test_other_family(self):
        for key in graphic.THEMES:
            other = graphic.other_family(key)
            self.assertIn(other, graphic.THEMES)
            self.assertNotEqual(key.startswith("light"), other.startswith("light"), key)

    def test_accent_tried_skips_the_one_in_place(self):
        self.assertEqual(graphic.accent_to_try("theme"), "blue")
        self.assertEqual(graphic.accent_to_try("blue"), "pink")
        self.assertEqual(graphic.accent_to_try(None), "blue")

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
        self.assertEqual(
            scenario.CHECKS,
            ("choix_listes", "themes_nouveaux", "polices_nouvelles", "accent_garde", "accent_perso", "choix_remis"),
        )
        self.assertEqual(len(scenario.TITLE), 2)

    def test_start_read_and_kept(self):
        ctx = FakeContext()
        run = scenario.GraphicRun(ctx)
        start = section(theme="Sépia", font="Mono", accent="Rose", custom="2f8f6b")
        with (
            mock.patch.object(graphic, "open_section", return_value=start),
            mock.patch.object(graphic, "read_custom", return_value="2f8f6b") as read_custom,
        ):
            run.lists_choices()
        self.assertEqual((run.theme, run.font, run.accent, run.custom), ("light-sepia", "mono", "pink", "2f8f6b"))
        self.assertIs(read_custom.call_args.args[1], start)

    def test_a_missing_preset_accent_fails(self):
        run = scenario.GraphicRun(FakeContext())
        nodes = [n for n in section() if n.label != "Turquoise"]
        with mock.patch.object(graphic, "open_section", return_value=nodes), self.assertRaises(UiError) as caught:
            run.lists_choices()
        self.assertIn("teal", str(caught.exception))

    def test_unreadable_start_fails_and_switches_are_skipped(self):
        ctx = FakeContext()
        run = scenario.GraphicRun(ctx)
        with (
            mock.patch.object(graphic, "open_section", return_value=section(theme="?", font="?", accent="?")),
            mock.patch.object(graphic.webview, "choice_index", return_value=None),
            self.assertRaises(UiError),
        ):
            run.lists_choices()
        with mock.patch.object(graphic, "choose_theme") as choose:
            for step in (run.new_themes, run.new_fonts, run.accent_kept, run.custom_applied, run.choice_put_back):
                with self.assertRaises(ScenarioSkipped):
                    step()
            choose.assert_not_called()

    def test_switches_put_the_start_back_even_on_failure(self):
        ctx = FakeContext()
        run = scenario.GraphicRun(ctx)
        run.theme, run.font, run.accent = "dark", "sans", "theme"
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

    def run_accents(self, phone: Phone) -> scenario.GraphicRun:
        run = scenario.GraphicRun(FakeContext())
        run.theme, run.font, run.accent, run.custom = phone.theme, phone.font, phone.accent, phone.custom
        with contextlib.ExitStack() as stack:
            for patch in phone.patches():
                stack.enter_context(patch)
            run.accent_kept()
            run.custom_applied()
            run.choice_put_back()
        return run

    def test_the_accent_stays_across_themes_and_the_start_is_put_back(self):
        phone = Phone("light-sepia", "lexend", "theme")
        run = self.run_accents(phone)
        self.assertEqual(
            phone.touches,
            ["accent:blue", "dark", "light-sepia", "accent:theme", "custom:7b3fa0", "accent:theme"],
        )
        self.assertEqual((phone.theme, phone.font, phone.accent), ("light-sepia", "lexend", "theme"))
        # No custom colour before: the invented one stays offered, and the log says so.
        self.assertEqual(phone.custom, "7b3fa0")
        self.assertIn("#7b3fa0 reste offerte sous « Personnalisée », non choisie", run.ctx.lines)

    def test_the_users_custom_colour_is_applied_again(self):
        phone = Phone("dark", "sans", "custom", custom="7b3fa0")
        run = self.run_accents(phone)
        self.assertEqual(
            phone.touches,
            ["accent:blue", "light", "dark", "accent:custom", "custom:2f8f6b", "custom:7b3fa0"],
        )
        self.assertEqual((phone.accent, phone.custom), ("custom", "7b3fa0"))
        self.assertFalse(any("reste offerte" in line for line in run.ctx.lines))

    def test_a_custom_colour_not_checked_fails_and_is_put_back(self):
        phone = Phone("light", "sans", "orange", custom="2f8f6b")
        apply = phone.apply_custom

        def apply_unchecked_once(d, hex6):
            """A phone that keeps the colour typed but never checks « Personnalisée », the first time."""
            if hex6 == "7b3fa0":
                phone.touches.append("custom:" + hex6)
                phone.custom = hex6
                raise UiError("« Personnalisée » ne se coche pas")
            return apply(d, hex6)

        phone.apply_custom = apply_unchecked_once
        run = scenario.GraphicRun(FakeContext())
        run.theme, run.font, run.accent, run.custom = phone.theme, phone.font, phone.accent, phone.custom
        with contextlib.ExitStack() as stack:
            for patch in phone.patches():
                stack.enter_context(patch)
            with self.assertRaises(UiError):
                run.custom_applied()
        self.assertEqual(phone.touches, ["custom:7b3fa0", "custom:2f8f6b", "accent:orange"])
        self.assertEqual((phone.accent, phone.custom), ("orange", "2f8f6b"))


if __name__ == "__main__":
    unittest.main()
