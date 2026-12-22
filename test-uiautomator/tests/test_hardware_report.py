"""Offline tests of the hardware report scenario's readers: no phone, no adb."""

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

from scenarios import hardware_report  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

FR = (Path(__file__).resolve().parents[2] / "src/i18n/fr.ts").read_text(encoding="utf-8")
APP_SRC = (
    Path(__file__).resolve().parents[2] / "src/components/options/resources/options_resources_component.ts"
).read_text(encoding="utf-8")


def fr_value(key: str) -> str:
    """The French text of key in src/i18n/fr.ts; fails the test when the key is absent."""
    m = re.search(rf'^\s*"{re.escape(key)}": "((?:[^"\\]|\\.)*)",?$', FR, re.MULTILINE)
    if m is None:
        raise AssertionError(f"{key} absent from fr.ts")
    return m.group(1)


def page(*texts: str, desc: str = ""):
    return parse_dump(dump(*(node(text=t) for t in texts), node(desc=desc)))


class ConstantsTest(unittest.TestCase):
    def test_constants_follow_the_dictionary(self):
        self.assertEqual(hardware_report.OPEN_LABEL, fr_value("resources.report.open"))
        self.assertEqual(hardware_report.PAGE_TITLE, fr_value("resources.report.title"))
        self.assertEqual(hardware_report.SHARE_LABEL, fr_value("resources.report.share"))
        self.assertEqual(hardware_report.JSON_LABEL, fr_value("resources.report.view_json"))
        self.assertEqual(hardware_report.FIRST_HEADING, f"== {fr_value('resources.section.system')} ==")
        self.assertEqual(hardware_report.LAST_HEADING, f"== {fr_value('resources.section.networks')} ==")

    def test_the_button_id_is_the_page_s(self):
        self.assertIn(f'id="{hardware_report.REPORT_BUTTON_ID}"', APP_SRC)


class MacTest(unittest.TestCase):
    def test_mac_re_matches_an_address_and_not_a_time(self):
        self.assertTrue(hardware_report.MAC_RE.search("address: AA:BB:CC:DD:EE:01"))
        self.assertTrue(hardware_report.MAC_RE.search("aa:bb:cc:dd:ee:01"))
        self.assertFalse(hardware_report.MAC_RE.search("12:30"))
        self.assertFalse(hardware_report.MAC_RE.search("Créé le 05/01/2026 23:00:00"))

    def test_mac_like_reads_texts_and_descriptions(self):
        self.assertEqual(hardware_report.mac_like(page("== Réseaux ==", "band: 5 GHz")), [])
        self.assertEqual(hardware_report.mac_like(page("x: AA:BB:CC:DD:EE:01")), ["x: AA:BB:CC:DD:EE:01"])
        self.assertEqual(hardware_report.mac_like(page(desc="AA:BB:CC:DD:EE:01")), ["AA:BB:CC:DD:EE:01"])


class PageTextTest(unittest.TestCase):
    def test_joins_every_node(self):
        text = hardware_report.page_text(page("== Système ==\nmodel: Phone X1", "== Réseaux ==", desc="Partager"))
        self.assertIn(hardware_report.FIRST_HEADING, text)
        self.assertIn(hardware_report.LAST_HEADING, text)
        self.assertIn("Partager", text)


if __name__ == "__main__":
    unittest.main()
