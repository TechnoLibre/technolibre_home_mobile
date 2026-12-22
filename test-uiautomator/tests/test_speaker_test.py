"""Offline tests of the speaker test scenario's readers: no phone, no adb."""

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

from scenarios import speaker_test  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

FR = (Path(__file__).resolve().parents[2] / "src/i18n/fr.ts").read_text(encoding="utf-8")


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
        self.assertEqual(speaker_test.SOUND_TITLE, fr_value("resources.sound.settings"))
        self.assertEqual(speaker_test.CARD_TITLE, fr_value("resources.speaker.title"))
        self.assertEqual(speaker_test.REMINDER, fr_value("resources.speaker.reminder"))
        self.assertEqual(
            speaker_test.TEST_LABELS,
            tuple(fr_value(f"resources.speaker.test.{i}") for i in ("left", "right", "both", "sweep", "loop")),
        )
        self.assertEqual(speaker_test.EARPIECE_LABEL, fr_value("resources.speaker.test.earpiece"))


class CardReadyTest(unittest.TestCase):
    def test_card_ready_needs_the_title_and_the_reminder(self):
        title, reminder = speaker_test.CARD_TITLE, speaker_test.REMINDER
        self.assertTrue(speaker_test.speaker_card_ready(page("Son et micros", title, reminder, "Gauche")))
        self.assertFalse(speaker_test.speaker_card_ready(page("Son et micros", title, "Gauche")))
        self.assertFalse(speaker_test.speaker_card_ready(page("Son et micros", reminder)))


class TestsListedTest(unittest.TestCase):
    def test_tests_listed_in_page_order(self):
        nodes = page(
            speaker_test.CARD_TITLE,
            "Gauche",
            "Droite",
            "Les deux",
            speaker_test.EARPIECE_LABEL,
            "Balayage 100 Hz → 10 kHz",
            "Boucle micro",
            "Micros (2)",
        )
        self.assertEqual(
            speaker_test.speaker_tests(nodes),
            ["Gauche", "Droite", "Les deux", "Écouteur d'appel", "Balayage 100 Hz → 10 kHz", "Boucle micro"],
        )

    def test_no_test_shown(self):
        self.assertEqual(speaker_test.speaker_tests(page("Son et micros", "Micros (2)")), [])


if __name__ == "__main__":
    unittest.main()
