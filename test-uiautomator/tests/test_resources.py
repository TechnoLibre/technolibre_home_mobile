"""Offline tests of the resources scenario's readers: no phone, no adb."""

from __future__ import annotations

import os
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


class SectionsTest(unittest.TestCase):
    def test_all_present(self):
        self.assertIn("Matériel", resources.SECTION_TITLES)
        self.assertEqual(resources.missing_sections(page(*resources.SECTION_TITLES)), [])

    def test_missing_are_named(self):
        nodes = page("Système", "Batterie", "GPS")
        self.assertEqual(resources.missing_sections(nodes), ["Réseaux", "Stockage", "Capteurs", "Matériel"])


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
