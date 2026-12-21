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


COMPONENT = (
    Path(__file__).resolve().parents[2] / "src/components/options/resources/options_resources_component.ts"
).read_text(encoding="utf-8")


def scroller(bounds="[0,200][1080,2200]"):
    """The page's scrollable column: page_top reads its top edge."""
    return node(bounds=bounds, extra='scrollable="true"')


class FamiliesTest(unittest.TestCase):
    def test_ids_follow_the_app(self):
        block = re.search(r"export const FAMILIES: .*? = \[(.*?)\];", VIEW, re.DOTALL)
        self.assertIsNotNone(block)
        self.assertEqual(resources.FAMILY_IDS, tuple(re.findall(r'id: "([a-z]+)"', block.group(1))))
        self.assertTrue(set(resources.TOC_FAMILIES) <= set(resources.FAMILY_IDS))
        self.assertIn("return `res-family-${id}`;", VIEW)
        self.assertEqual(resources.family_anchor("energy"), "res-family-energy")
        self.assertIn("t-att-id=\"'res-toc-' + family.id\"", COMPONENT)
        self.assertEqual(resources.toc_id("connectivity"), "res-toc-connectivity")
        self.assertIn(f'id="{resources.OPEN_ALL_ID}"', COMPONENT)
        self.assertIn(f'id="{resources.CLOSE_ALL_ID}"', COMPONENT)

    def test_markers_are_the_app_texts_of_known_sections(self):
        keys = {
            "system": "resources.top.open",
            "chip": "resources.hw.memory",
            "usb": "resources.usb.power",
            "display": "resources.hw.display",
            "audio": "resources.sound.settings",
            "buttons": "resources.buttons.heading",
            "cameras": "resources.hw.cameras",
        }
        self.assertEqual(dict(resources.OPEN_MARKERS), {s: fr_value(k) for s, k in keys.items()})
        ids = section_ids()
        self.assertEqual([s for s, _ in resources.OPEN_MARKERS], [i for i in ids if i in keys])
        # A marker never names a section or a family: the folded page would show it.
        for _, marker in resources.OPEN_MARKERS:
            self.assertNotIn(marker, (*resources.FAMILY_TITLES, *resources.SECTION_TITLES))

    def test_open_sections(self):
        self.assertEqual(resources.open_sections(page(*resources.SECTION_TITLES)), [])
        nodes = page("Système", "Classement des applis", "Son et micros", "Réglages du son", "Caméras et lampe")
        self.assertEqual(resources.open_sections(nodes), ["system", "audio"])
        every = page(*(marker for _, marker in resources.OPEN_MARKERS))
        self.assertEqual(resources.open_sections(every), [s for s, _ in resources.OPEN_MARKERS])

    def test_guides_listed(self):
        self.assertEqual(resources.GUIDE_TITLES, (fr_value("guide.repair.title"), fr_value("guide.free_os.title")))
        self.assertEqual(resources.guides_listed(page(*resources.SECTION_TITLES)), [])
        self.assertEqual(resources.guides_listed(page("Matériel", "Guide de réparation")), ["Guide de réparation"])


class HeadingOnPageTest(unittest.TestCase):
    BOTTOM = 2100

    def shown(self, bounds: str, family: str = "energy") -> bool:
        nodes = parse_dump(dump(scroller(), node(text="Énergie", rid="res-family-energy", bounds=bounds)))
        return resources.heading_on_page(nodes, family, self.BOTTOM)

    def test_heading_at_the_page_top(self):
        self.assertTrue(self.shown("[40,200][600,260]"))
        # Rounded a few pixels above the page's top edge.
        self.assertTrue(self.shown("[40,197][600,257]"))

    def test_heading_off_the_page(self):
        # Under the title bar, below the navigation, collapsed.
        for bounds in ("[40,150][600,210]", "[40,2080][600,2140]", "[0,0][0,0]"):
            self.assertFalse(self.shown(bounds), msg=bounds)

    def test_another_family(self):
        self.assertFalse(self.shown("[40,200][600,260]", family="connectivity"))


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


class UsbPortTest(unittest.TestCase):
    CARD = (
        "Batterie et charge",
        "Tension",
        "4.10 V",
        "Port USB",
        "Courant et charge",
        "Source",
        "un ordinateur, ou un chargeur que le téléphone ne reconnaît pas comme tel",
        "USB",
        "Charge",
        "En charge",
        "Courant",
        "mesure instantanée ; le sens vient de l'état de la charge",
        "1200 mA, vers la batterie",
        "Tension",
        "4.20 V",
    )

    def test_card_read_after_its_title(self):
        nodes = page(*self.CARD)
        self.assertTrue(resources.usb_answered(nodes))
        self.assertEqual(resources.usb_reading(nodes), {"charge": "En charge", "current": "1200 mA, vers la batterie"})

    def test_current_unmeasured_has_no_hint(self):
        nodes = page("Courant et charge", "Charge", "Pleine", "Courant", "Non disponible", "Tension", "4.35 V")
        self.assertEqual(resources.usb_reading(nodes)["current"], "Non disponible")

    def test_waiting_card_is_not_answered(self):
        self.assertFalse(resources.usb_answered(page("Port USB", "Courant et charge", "…")))
        self.assertFalse(resources.usb_answered(page("Port USB")))
        self.assertTrue(resources.usb_answered(page("Courant et charge", "Non disponible")))

    def test_unavailable_or_unreadable_card_fails(self):
        with self.assertRaises(UiError):
            resources.usb_reading(page("Courant et charge", "Non disponible"))
        with self.assertRaises(UiError):
            resources.usb_reading(page("Courant et charge", "Charge", "beaucoup"))
        with self.assertRaises(UiError):
            resources.usb_reading(page("Port USB"))

    def test_debugging_row_skips_its_hint(self):
        nodes = page(
            "Débogage USB",
            "à désactiver hors développement : un ordinateur autorisé peut commander le téléphone",
            "Activé, en cours sur ce câble",
            "Options pour les développeurs",
            "Activées",
        )
        self.assertEqual(resources.usb_debugging(nodes), "Activé, en cours sur ce câble")
        self.assertEqual(resources.usb_debugging(page("Débogage USB", "Désactivé", "Options pour les développeurs")),
                         "Désactivé")
        self.assertIsNone(resources.usb_debugging(page("Courant et charge")))

    def test_labels_are_the_app_texts(self):
        self.assertEqual(resources.USB_TITLE, fr_value("resources.usb.power"))
        self.assertEqual(resources.USB_CHARGE_LABEL, fr_value("resources.usb.status"))
        self.assertEqual(resources.USB_CURRENT_LABEL, fr_value("resources.usb.current"))
        self.assertEqual(resources.USB_VOLTAGE_LABEL, fr_value("resources.usb.voltage"))
        self.assertEqual(resources.USB_DEBUG_LABEL, fr_value("resources.usb.adb"))
        self.assertEqual(resources.USB_DEV_LABEL, fr_value("resources.usb.dev_options"))
        statuses = ("charging", "discharging", "not_charging", "full", "unknown")
        self.assertEqual(resources.USB_STATUSES, tuple(fr_value(f"resources.usb.status.{s}") for s in statuses))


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

    def test_checks_in_order(self):
        source = (ROOT / "scenarios/resources.py").read_text(encoding="utf-8")
        names = re.findall(r'ctx\.check\("([a-z_]+)"', source)
        self.assertEqual(
            names,
            ["sections_ressources", "tout_ouvrir", "sur_cette_page", "tout_fermer", "niveau_batterie", "port_usb",
             "classements"],
        )


if __name__ == "__main__":
    unittest.main()
