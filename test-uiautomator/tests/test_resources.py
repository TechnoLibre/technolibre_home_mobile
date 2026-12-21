"""Offline tests of the resources scenario's readers: no phone, no adb."""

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

from scenarios import DEFAULT, SCENARIOS  # noqa: E402
from scenarios import resources  # noqa: E402
from uia.errors import UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402


def page(*texts: str):
    return parse_dump(dump(*(node(text=t) for t in texts)))


FR = (Path(__file__).resolve().parents[2] / "src/i18n/fr.ts").read_text(encoding="utf-8")
VIEW = (Path(__file__).resolve().parents[2] / "src/components/options/resources/resources_view.ts").read_text(
    encoding="utf-8"
)


def fr_value(key: str) -> str:
    """The French text of key in src/i18n/fr.ts; fails the test when the key is absent."""
    m = re.search(rf'^\s*"{re.escape(key)}": "((?:[^"\\]|\\.)*)",?$', FR, re.MULTILINE)
    if m is None:
        raise AssertionError(f"{key} absent from fr.ts")
    return m.group(1)


def section_ids() -> list[str]:
    """The ids of SECTION_IDS in resources_view.ts, in their order."""
    block = re.search(r"export const SECTION_IDS = \[(.*?)\] as const;", VIEW, re.DOTALL)
    if block is None:
        raise AssertionError("SECTION_IDS absent from resources_view.ts")
    return re.findall(r'"([a-z]+)"', block.group(1))


class SectionsTest(unittest.TestCase):
    def test_all_present(self):
        titles = (*resources.FAMILY_TITLES, *resources.SECTION_TITLES)
        self.assertEqual(resources.missing_sections(page(*titles)), [])

    def test_missing_are_named(self):
        nodes = page("Système", "Énergie", "Batterie et charge", "Localisation (GPS)")
        missing = resources.missing_sections(nodes)
        self.assertEqual(missing[:2], ["Matériel", "Connectivité"])
        self.assertIn("Puce et mémoire", missing)
        self.assertNotIn("Batterie et charge", missing)

    def test_titles_are_the_app_texts_in_its_order(self):
        families = ("system", "energy", "hardware", "connectivity")
        self.assertEqual(resources.FAMILY_TITLES, tuple(fr_value(f"resources.family.{f}") for f in families))
        ids = section_ids()
        self.assertEqual(resources.SECTION_TITLES, tuple(fr_value(f"resources.section.{i}") for i in ids))
        self.assertEqual(resources.BATTERY_TITLE, fr_value("resources.section.battery"))

    def test_section_head_id_follows_the_app(self):
        self.assertIn("return `res-${id}-head`;", VIEW)
        self.assertEqual(resources.section_head_id("system"), "res-system-head")


class BatteryLevelTest(unittest.TestCase):
    def test_reads_the_value_after_the_label(self):
        self.assertEqual(resources.battery_level(page("Batterie", "Niveau", "87 %", "Alimentation", "42 %")), 87)

    def test_bounds(self):
        self.assertEqual(resources.battery_level(page("Niveau", "0 %")), 0)
        self.assertEqual(resources.battery_level(page("Niveau", "100 %")), 100)

    def test_unavailable_is_none(self):
        self.assertIsNone(resources.battery_level(page("Niveau", "Non disponible")))

    def test_no_label(self):
        with self.assertRaises(UiError):
            resources.battery_level(page("Batterie", "87 %"))

    def test_label_without_value(self):
        with self.assertRaises(UiError):
            resources.battery_level(page("Niveau"))

    def test_unreadable_values(self):
        for value in ("…", "101 %", "87", "abc %"):
            with self.assertRaises(UiError, msg=value):
                resources.battery_level(page("Niveau", value))


class RankingsTest(unittest.TestCase):
    def test_all_sections_present(self):
        self.assertEqual(resources.missing_top_sections(page(*resources.TOP_SECTION_TITLES)), [])

    def test_missing_sections_are_named(self):
        self.assertEqual(
            resources.missing_top_sections(page("Processus d'ERPLibre")),
            ["Données réseau par appli", "Temps d'écran par appli"],
        )

    def test_usage_access_missing(self):
        self.assertTrue(resources.usage_access_missing(page("Accès aux données d'utilisation")))
        self.assertFalse(resources.usage_access_missing(page("Wi-Fi")))

    def test_own_memory_values(self):
        nodes = page("Mémoire (PSS)", "80.0 Mo", "Mémoire (PSS)", "Non disponible")
        self.assertEqual(resources.own_memory_values(nodes), ["80.0 Mo", "Non disponible"])

    def test_own_memory_without_label(self):
        with self.assertRaises(UiError):
            resources.own_memory_values(page("Processus d'ERPLibre"))

    def test_own_memory_unreadable(self):
        with self.assertRaises(UiError):
            resources.own_memory_values(page("Mémoire (PSS)", "beaucoup"))


class RegistryTest(unittest.TestCase):
    def test_registered_and_default(self):
        self.assertIs(SCENARIOS["resources"], resources)
        self.assertIn("resources", DEFAULT)
        self.assertTrue(resources.__doc__ and callable(resources.run))


if __name__ == "__main__":
    unittest.main()
