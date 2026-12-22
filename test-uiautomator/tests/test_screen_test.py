"""Offline tests of the screen test scenario's readers: no phone, no adb."""

from __future__ import annotations

import os
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import dump, node  # noqa: E402

from scenarios import screen_test  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

FR = (Path(__file__).resolve().parents[2] / "src/i18n/fr.ts").read_text(encoding="utf-8")


def fr_value(key: str) -> str:
    """The French text of key in src/i18n/fr.ts; fails the test when the key is absent."""
    m = re.search(rf'^\s*"{re.escape(key)}": "((?:[^"\\]|\\.)*)",?$', FR, re.MULTILINE)
    if m is None:
        raise AssertionError(f"{key} absent from fr.ts")
    return m.group(1)


def fill(template: str, **values: object) -> str:
    """template with each {name} replaced, as t() does."""
    for name, value in values.items():
        template = template.replace("{" + name + "}", str(value))
    return template


def page(*texts: str, descs: tuple[str, ...] = ()):
    return parse_dump(dump(*(node(text=t) for t in texts), *(node(desc=d) for d in descs)))


class ConstantsTest(unittest.TestCase):
    def test_constants_follow_the_dictionary(self):
        self.assertEqual(screen_test.DISPLAY_MARKER, fr_value("resources.hw.display"))
        self.assertEqual(screen_test.CARD_TITLE, fr_value("resources.screen_test.title"))
        self.assertEqual(screen_test.PIXELS_LABEL, fr_value("resources.screen_test.test.pixels"))
        self.assertEqual(screen_test.GRID_LABEL, fr_value("resources.screen_test.test.grid"))
        self.assertEqual(screen_test.TOUCH_LABEL, fr_value("resources.screen_test.test.touch"))
        self.assertEqual(screen_test.PIXELS_STEP, fr_value("resources.screen_test.pixels.step"))
        self.assertEqual(
            screen_test.COLOURS,
            tuple(fr_value(f"resources.screen_test.color.{c}") for c in ("black", "white", "red", "green", "blue")),
        )
        self.assertEqual(screen_test.PIXELS_STOPPED, fr_value("resources.screen_test.pixels.stopped"))
        self.assertEqual(screen_test.OLED_STEP, fr_value("resources.screen_test.oled.step"))
        self.assertEqual(screen_test.GRID_STEP, fr_value("resources.screen_test.grid.step"))
        self.assertEqual(screen_test.TOUCH_STEP, fr_value("resources.screen_test.touch.step"))
        self.assertEqual(screen_test.TOUCH_NONE, fill(fr_value("resources.screen_test.touch.max_other"), max=0))

    def test_pixels_step_names_the_colour(self):
        self.assertEqual(
            screen_test.pixels_step(2),
            fill(fr_value("resources.screen_test.pixels.step"), n=2, total=5, color="blanc"),
        )


class GridResultTest(unittest.TestCase):
    def test_grid_re_reads_both_forms(self):
        cell = fill(fr_value("resources.screen_test.grid.cell"), row=2, col=1)
        one = fill(fr_value("resources.screen_test.grid.untouched_one"), count=1, total=9, cells=cell)
        many = fill(fr_value("resources.screen_test.grid.untouched_other"), count=78, total=78, cells=cell)
        self.assertEqual(screen_test.grid_result(page("Test de l'écran", one)), (1, 9))
        self.assertEqual(screen_test.grid_result(page("Test de l'écran", many)), (78, 78))

    def test_no_result_reads_none(self):
        all_cells = fill(fr_value("resources.screen_test.grid.all"), total=9)
        self.assertIsNone(screen_test.grid_result(page("Test de l'écran", all_cells)))


class LayerOpenTest(unittest.TestCase):
    def test_each_layer_step_reads_open(self):
        self.assertTrue(screen_test.layer_open(page(descs=(screen_test.pixels_step(3),))))
        self.assertTrue(screen_test.layer_open(page(screen_test.pixels_step(1))))
        self.assertTrue(screen_test.layer_open(page(screen_test.OLED_STEP)))
        self.assertTrue(screen_test.layer_open(page(screen_test.GRID_STEP)))
        self.assertTrue(screen_test.layer_open(page(screen_test.TOUCH_STEP)))
        one = fill(fr_value("resources.screen_test.touch.count_one"), count=1)
        four = fill(fr_value("resources.screen_test.touch.count_other"), count=4)
        self.assertTrue(screen_test.layer_open(page(one)))
        self.assertTrue(screen_test.layer_open(page(four)))

    def test_the_card_reads_closed(self):
        nodes = page(
            screen_test.CARD_TITLE,
            screen_test.PIXELS_LABEL,
            fill(fr_value("resources.screen_test.pixels.stopped"), n=2, total=5),
            screen_test.TOUCH_NONE,
        )
        self.assertFalse(screen_test.layer_open(nodes))


if __name__ == "__main__":
    unittest.main()
