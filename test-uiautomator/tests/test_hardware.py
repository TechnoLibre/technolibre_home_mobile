"""Offline tests of the hardware scenario's readers: no phone, no adb."""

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
from scenarios import hardware  # noqa: E402
from uia.errors import UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

DEPTH = "Capteur de profondeur (ToF / lidar)"
NO_DEPTH = "Aucun capteur de profondeur (lidar, ToF) n'est ouvert aux applis sur ce téléphone."


def page(*texts: str):
    return parse_dump(dump(*(node(text=t) for t in texts)))


class CameraIdsTest(unittest.TestCase):
    def test_ids_in_dump_order(self):
        nodes = page("Caméra 0 · arrière", "Résolution", "Caméra 1 · avant")
        self.assertEqual(hardware.camera_ids(nodes), ["0", "1"])

    def test_no_camera(self):
        self.assertEqual(hardware.camera_ids(page("Matériel")), [])

    def test_title_needs_the_separator(self):
        self.assertEqual(hardware.camera_ids(page("Caméras", "Caméra 2")), [])


class DepthReportedTest(unittest.TestCase):
    def test_depth_sensor_row(self):
        self.assertTrue(hardware.depth_reported(page("Caméra 3 · arrière", DEPTH, "Oui")))

    def test_no_depth_line(self):
        self.assertFalse(hardware.depth_reported(page("Caméra 0 · arrière", NO_DEPTH)))

    def test_neither_raises(self):
        with self.assertRaises(UiError):
            hardware.depth_reported(page("Caméra 0 · arrière", "Résolution"))


class TorchStateTest(unittest.TestCase):
    def test_each_state(self):
        expected = {
            "Allumée": "on",
            "Éteinte": "off",
            "Indisponible : une caméra utilise le flash": "unavailable",
            "Pas de lampe sur ce téléphone": "none",
        }
        self.assertEqual(hardware.TORCH_STATES, expected)
        for text, state in expected.items():
            self.assertEqual(hardware.torch_state(page("Lampe", text)), state, msg=text)

    def test_no_state_raises(self):
        with self.assertRaises(UiError):
            hardware.torch_state(page("Lampe"))


class RegistryTest(unittest.TestCase):
    def test_registered_and_default(self):
        self.assertIs(SCENARIOS["hardware"], hardware)
        self.assertIn("hardware", DEFAULT)
        self.assertTrue(hardware.__doc__ and callable(hardware.run))

    def test_runs_after_resources(self):
        names = list(SCENARIOS)
        self.assertEqual(names.index("hardware"), names.index("resources") + 1)

    def test_manual_pairs(self):
        self.assertTrue(hardware.MANUAL)
        for item in hardware.MANUAL:
            self.assertIsInstance(item, tuple)
            self.assertEqual(len(item), 2)
            for text in item:
                self.assertIsInstance(text, str)
                self.assertTrue(text.strip())


if __name__ == "__main__":
    unittest.main()
