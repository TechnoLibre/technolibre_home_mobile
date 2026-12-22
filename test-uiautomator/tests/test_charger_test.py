"""Offline tests of the charger tester scenario's readers: no phone, no adb."""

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

from scenarios import charger_test, resources  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

FR = (Path(__file__).resolve().parents[2] / "src/i18n/fr.ts").read_text(encoding="utf-8")

#: Every reason of an unknown, in the dictionary's order.
REASONS = (
    "no_current", "not_plugged", "unplugged", "too_few", "nearly_full", "charge_paused", "unit_unsure", "interrupted",
)


def fr_value(key: str) -> str:
    """The French text of key in src/i18n/fr.ts; fails the test when the key is absent."""
    m = re.search(rf'^\s*"{re.escape(key)}": "((?:[^"\\]|\\.)*)",?$', FR, re.MULTILINE)
    if m is None:
        raise AssertionError(f"{key} absent from fr.ts")
    return m.group(1)


def page(*texts: str):
    return parse_dump(dump(*(node(text=t) for t in texts)))


class ConstantsTest(unittest.TestCase):
    def test_constants_follow_the_dictionary(self):
        self.assertEqual(charger_test.CARD_TITLE, fr_value("resources.charger.title"))
        self.assertEqual(charger_test.MEASURE_LABEL, fr_value("resources.charger.measure"))
        self.assertEqual(
            charger_test.VERDICTS,
            tuple(fr_value(f"resources.charger.verdict.{v}") for v in ("slow", "ok", "fast")),
        )
        self.assertEqual(
            charger_test.UNKNOWN_LINES,
            tuple(fr_value(f"resources.charger.unknown.{r}") for r in REASONS),
        )
        self.assertEqual(charger_test.NOT_PLUGGED, fr_value("resources.charger.unknown.not_plugged"))
        self.assertEqual(resources.USB_TITLE, fr_value("resources.usb.power"))

    def test_the_title_is_not_a_reason(self):
        # « Inconnue » is also the USB card's unknown source: it never stands for a result
        self.assertNotIn(fr_value("resources.charger.unknown.title"), charger_test.UNKNOWN_LINES)


class ResultTest(unittest.TestCase):
    def test_reads_a_verdict_with_its_mean(self):
        nodes = page(
            "Courant et charge", "Correct", "1200 mA",
            charger_test.CARD_TITLE, "Mesurer 30 s", "Correct", "Courant moyen", "1350 mA", "Tension", "4.20 V",
        )
        self.assertEqual(charger_test.result_of(nodes), ("verdict", "Correct 1350 mA"))

    def test_reads_a_negative_mean(self):
        nodes = page(charger_test.CARD_TITLE, "Lent", "Courant moyen", "-120 mA")
        self.assertEqual(charger_test.result_of(nodes), ("verdict", "Lent -120 mA"))

    def test_reads_an_unknown_by_its_line(self):
        line = fr_value("resources.charger.unknown.not_plugged")
        nodes = page(charger_test.CARD_TITLE, "Mesurer 30 s", "Inconnue", line)
        self.assertEqual(charger_test.result_of(nodes), ("unknown", line))
        paused = fr_value("resources.charger.unknown.charge_paused")
        self.assertEqual(charger_test.result_of(page(charger_test.CARD_TITLE, paused)), ("unknown", paused))

    def test_nothing_while_the_measure_runs(self):
        nodes = page(charger_test.CARD_TITLE, "Mesurer 30 s", "Arrêter", "12 s sur 30")
        self.assertIsNone(charger_test.result_of(nodes))

    def test_a_word_without_its_mean_is_not_a_result(self):
        self.assertIsNone(charger_test.result_of(page(charger_test.CARD_TITLE, "Rapide")))

    def test_nothing_above_the_card_counts(self):
        line = fr_value("resources.charger.unknown.no_current")
        self.assertIsNone(charger_test.result_of(page("Rapide", "1800 mA", line)))
        self.assertIsNone(charger_test.result_of(page("Rapide", "1800 mA", charger_test.CARD_TITLE)))

    def test_ma_re_reads_whole_currents_only(self):
        self.assertTrue(charger_test.MA_RE.match("1200 mA"))
        self.assertTrue(charger_test.MA_RE.match("-80 mA"))
        self.assertFalse(charger_test.MA_RE.match("1.2 A"))
        self.assertFalse(charger_test.MA_RE.match("Correct · 1200 mA"))


if __name__ == "__main__":
    unittest.main()
