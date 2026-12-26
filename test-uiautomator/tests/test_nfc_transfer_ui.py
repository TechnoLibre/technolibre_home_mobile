"""Offline tests of the nfc_transfer_ui scenario: no phone, no adb.

The dumps are invented screens shaped like the app's.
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
sys.path.insert(0, str(Path(__file__).resolve().parent))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import RecordingDevice, dump, node  # noqa: E402

from scenarios import DEFAULT, SCENARIOS, nfc_transfer_ui  # noqa: E402
from uia.errors import ScenarioSkipped, UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402
from uia.runner import PASS, Context  # noqa: E402

APP = ROOT.parent
FR = (APP / "src/i18n/fr.ts").read_text(encoding="utf-8")
SETTINGS_TS = (APP / "src/services/nfcTransfer/transferSettings.ts").read_text(encoding="utf-8")
COMPONENTS = APP / "src/components/nfc_transfer"
NBSP = "\u00a0"


def fr_value(key: str) -> str:
    """The French text of key in src/i18n/fr.ts; fails the test when the key is absent."""
    m = re.search(rf'^\s*"{re.escape(key)}": "((?:[^"\\]|\\.)*)",?$', FR, re.MULTILINE)
    if m is None:
        raise AssertionError(f"{key} absent from fr.ts")
    return m.group(1)


def ts_number(name: str) -> int:
    """The value of `export const <name> = <digits>;` in transferSettings.ts."""
    m = re.search(rf"export const {name} = ([\d_]+);", SETTINGS_TS)
    if m is None:
        raise AssertionError(f"{name} absent from transferSettings.ts")
    return int(m.group(1).replace("_", ""))


def french_size(n: int) -> str:
    """formatBytes(n, "fr") for a whole number of Ko or Mo, its no-break space as a plain one."""
    if n >= 1_048_576 and n % 1_048_576 == 0:
        return f"{n // 1_048_576} Mo"
    if n % 1024 == 0:
        return f"{n // 1024} Ko"
    raise AssertionError(f"{n} is not a whole number of Ko or Mo")


def page(*nodes: str):
    return parse_dump(dump(*nodes))


class Clock:
    """A stand-in for the scenario's time module: sleep moves monotonic forward, at once."""

    def __init__(self):
        self.now = 0.0

    def monotonic(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.now += seconds


class Screens(RecordingDevice):
    """A RecordingDevice whose dumps follow the back presses.

    phases[i] lists the XML dumps read after i presses (the last phase
    holds for any further press); within a phase the dumps are read in
    turn and the last one repeats.
    """

    def __init__(self, *phases: list[str]):
        super().__init__()
        self.phases = [list(p) for p in phases]
        self.backs = 0

    def back(self):
        self.backs += 1
        super().back()

    def dump(self, retries=3):
        phase = self.phases[min(self.backs, len(self.phases) - 1)]
        return parse_dump(phase.pop(0) if len(phase) > 1 else phase[0])


def hub_xml() -> str:
    m = nfc_transfer_ui
    return dump(
        node(rid=m.HUB_ID),
        node(text=m.RECEIVE, rid=m.RECEIVE_ID),
        node(text=m.SEND, rid=m.SEND_ID),
    )


def receive_xml(*texts: str) -> str:
    return dump(node(rid=nfc_transfer_ui.RECEIVE_SCREEN_ID), *(node(text=t) for t in texts))


PERMISSION_XML = dump(node(text="Autoriser", pkg="com.android.permissioncontroller"))
PICKER_XML = dump(node(text="Récents", pkg="com.android.documentsui"))
SEND_XML = dump(
    node(rid=nfc_transfer_ui.SEND_SCREEN_ID),
    node(text=nfc_transfer_ui.PICK, rid=nfc_transfer_ui.PICK_ID),
)


class ConstantsTest(unittest.TestCase):
    def test_labels_follow_the_dictionary(self):
        m = nfc_transfer_ui
        self.assertEqual(m.OPTIONS_ROW, fr_value("options.nfc_transfer"))
        self.assertEqual(m.RECEIVE, fr_value("nfc_transfer.receive"))
        self.assertEqual(m.SEND, fr_value("nfc_transfer.send"))
        self.assertEqual(m.APPROACH, fr_value("nfc_transfer.receive.approach"))
        self.assertEqual(m.PICK, fr_value("nfc_transfer.send.pick"))
        self.assertEqual(m.NO_HCE, fr_value("nfc_transfer.no_hce"))
        self.assertEqual(m.NO_PICKER, fr_value("nfc_transfer.failure.no_picker"))
        self.assertEqual(
            m.HUB_NOTES,
            tuple(fr_value(f"nfc_transfer.{k}") for k in ("android_only", "removed", "nfc_unsupported", "nfc_off")),
        )

    def test_search_word_finds_the_row(self):
        word = nfc_transfer_ui.SEARCH
        self.assertTrue(word.isascii())
        self.assertIn(word, fr_value("options.keywords.nfc-transfer").split())
        self.assertIn(word, nfc_transfer_ui.OPTIONS_ROW.lower())

    def test_defaults_follow_the_settings(self):
        self.assertEqual(nfc_transfer_ui.THRESHOLD_DEFAULT, "1 Mo")
        self.assertEqual(nfc_transfer_ui.MAX_DEFAULT, "50 Mo")
        self.assertEqual(nfc_transfer_ui.THRESHOLD_DEFAULT, french_size(ts_number("DEFAULT_THRESHOLD")))
        self.assertEqual(nfc_transfer_ui.MAX_DEFAULT, french_size(ts_number("DEFAULT_MAX_RECEIVE")))

    def test_ids_are_those_of_the_screens(self):
        m = nfc_transfer_ui
        sources = {
            "hub": (COMPONENTS / "hub/nfc_transfer_hub_component.ts").read_text(encoding="utf-8"),
            "receive": (COMPONENTS / "receive/nfc_transfer_receive_component.ts").read_text(encoding="utf-8"),
            "send": (COMPONENTS / "send/nfc_transfer_send_component.ts").read_text(encoding="utf-8"),
            "settings": (COMPONENTS / "settings/nfc_transfer_settings_component.ts").read_text(encoding="utf-8"),
        }
        for where, rid in (
            ("hub", m.HUB_ID),
            ("hub", m.SETTINGS_ID),
            ("hub", m.RECEIVE_ID),
            ("hub", m.SEND_ID),
            ("receive", m.RECEIVE_SCREEN_ID),
            ("send", m.SEND_SCREEN_ID),
            ("send", m.PICK_ID),
            ("settings", m.THRESHOLD_ID),
            ("settings", m.MAX_ID),
        ):
            self.assertIn(f'id="{rid}"', sources[where], f"{rid} in {where}")
        registry = (APP / "src/components/options/optionsRegistry.ts").read_text(encoding="utf-8")
        self.assertIn(f'id: "{m.ROW_ID}"', registry)

    def test_checks_in_order(self):
        self.assertEqual(
            nfc_transfer_ui.CHECKS,
            ("options_ligne_et_hub", "recevoir_attend_puis_annuler", "reglages_par_defaut", "envoyer_sans_fichier"),
        )

    def test_every_manual_line_is_in_both_languages(self):
        self.assertGreaterEqual(len(nfc_transfer_ui.MANUAL), 20)
        for item in nfc_transfer_ui.MANUAL:
            self.assertEqual(len(item), 2, item)
            fr, en = item
            self.assertTrue(fr.strip() and en.strip(), item)
            self.assertNotEqual(fr, en)
        self.assertEqual(len({fr for fr, _ in nfc_transfer_ui.MANUAL}), len(nfc_transfer_ui.MANUAL))

    def test_lists_the_nfc_reasons_open_and_the_history(self):
        lines = [fr for fr, _ in nfc_transfer_ui.MANUAL]
        self.assertTrue(any("Android 9 ou moins" in fr and "plus lentement" in fr for fr in lines))
        self.assertTrue(any(fr.startswith("Wi-Fi coupé sur le récepteur") for fr in lines))
        self.assertTrue(any("« Ouvrir » la joue dans le lecteur" in fr for fr in lines))
        self.assertTrue(any("Ajouter à la galerie ERPLibre" in fr and "Reçu par NFC" in fr for fr in lines))
        self.assertTrue(any("Fichier supprimé du téléphone." in fr and "Tout effacer" in fr for fr in lines))
        self.assertFalse(any("Wi-Fi Direct refusé" in fr for fr in lines))
        # A transfer that ends once its screen is left, and a receiver below Android 10, have their rows too.
        self.assertTrue(any(fr.startswith("Écran de réception quitté") and "Annulé" in fr for fr in lines))
        self.assertTrue(any(fr.startswith("Récepteur Android 9 : après une photo reçue") for fr in lines))
        self.assertFalse(any("ne peut pas utiliser le Wi-Fi Direct, l'émetteur" in fr for fr in lines))

    def test_lists_a_receiver_screen_turned_off_mid_transfer(self):
        # Only two phones show it: the receiver's reader mode goes off with its screen, the sender polls on.
        lines = [fr for fr, _ in nfc_transfer_ui.MANUAL if fr.startswith("Écran du récepteur éteint")]
        self.assertEqual(len(lines), 1)
        self.assertIn("Rapprochez à nouveau les téléphones pour reprendre", lines[0])
        self.assertIn("balise inconnue", lines[0])
        self.assertIn("Android 15", lines[0])


class RegistrationTest(unittest.TestCase):
    def test_registered_after_nfc_ui_and_run_by_default(self):
        self.assertIs(SCENARIOS["nfc_transfer_ui"], nfc_transfer_ui)
        names = list(SCENARIOS)
        self.assertEqual(names.index("nfc_transfer_ui"), names.index("nfc_ui") + 1)
        self.assertFalse(getattr(nfc_transfer_ui, "SEMI_AUTOMATIC", False))
        self.assertIn("nfc_transfer_ui", DEFAULT)
        self.assertEqual(nfc_transfer_ui.NAME, "nfc_transfer_ui")
        self.assertEqual(nfc_transfer_ui.TITLE, ("Écrans du transfert NFC", "NFC transfer screens"))


class ReadersTest(unittest.TestCase):
    def test_hub_note_names_the_note_shown(self):
        off = nfc_transfer_ui.HUB_NOTES[3]
        self.assertEqual(nfc_transfer_ui.hub_note(page(node(text=off))), off)
        self.assertIsNone(nfc_transfer_ui.hub_note(page(node(text=nfc_transfer_ui.RECEIVE))))

    def test_hub_ready_needs_both_buttons(self):
        m = nfc_transfer_ui
        both = page(node(text=m.RECEIVE, rid=m.RECEIVE_ID), node(text=m.SEND, rid=m.SEND_ID))
        self.assertTrue(m.hub_ready(both))
        self.assertFalse(m.hub_ready(page(node(text=m.RECEIVE, rid=m.RECEIVE_ID))))

    def test_require_ready_skips_with_the_note(self):
        off = nfc_transfer_ui.HUB_NOTES[3]
        with self.assertRaises(ScenarioSkipped) as cm:
            nfc_transfer_ui.require_ready(page(node(text=off)))
        self.assertIn(off, str(cm.exception))
        self.assertIsNone(nfc_transfer_ui.require_ready(page(node(text="⚙", rid=nfc_transfer_ui.SETTINGS_ID))))

    def test_shown_size_reads_the_select_with_its_no_break_space(self):
        m = nfc_transfer_ui
        self.assertEqual(m.shown_size(page(node(text=f"1{NBSP}Mo", rid=m.THRESHOLD_ID)), m.THRESHOLD_ID), "1 Mo")
        self.assertEqual(m.shown_size(page(node(desc=f"256{NBSP}Ko", rid=m.THRESHOLD_ID)), m.THRESHOLD_ID), "256 Ko")
        self.assertEqual(m.shown_size(page(node(text="1,5 Mo", rid=m.MAX_ID)), m.MAX_ID), "1,5 Mo")
        self.assertIsNone(m.shown_size(page(node(text="", rid=m.MAX_ID)), m.MAX_ID))
        self.assertIsNone(m.shown_size(page(node(text="50 Mo", rid="other")), m.MAX_ID))

    def test_outside_app_names_the_picker(self):
        picker = page(node(text="Récents", pkg="com.android.documentsui"))
        self.assertEqual(nfc_transfer_ui.outside_app(picker), "com.android.documentsui")
        self.assertIsNone(nfc_transfer_ui.outside_app(page(node(text=nfc_transfer_ui.PICK))))
        self.assertIsNone(nfc_transfer_ui.outside_app([]))

    def test_outside_app_never_takes_a_system_window_for_the_picker(self):
        m = nfc_transfer_ui
        for pkg in ("android", "com.android.systemui", "com.android.permissioncontroller"):
            self.assertIsNone(m.outside_app(page(node(text="x", pkg=pkg))), pkg)
        both = page(node(text="9:41", pkg="com.android.systemui"), node(text="Récents", pkg="com.android.documentsui"))
        self.assertEqual(m.outside_app(both), "com.android.documentsui")


class SettingsCheckTest(unittest.TestCase):
    def _check(self, threshold: str, maximum: str):
        m = nfc_transfer_ui
        nodes = page(node(text=threshold, rid=m.THRESHOLD_ID), node(text=maximum, rid=m.MAX_ID))
        logs: list[str] = []
        ctx = mock.Mock(device=mock.Mock(), log=logs.append)
        with mock.patch.object(m, "open_settings", lambda d: nodes):
            m.check_settings(ctx)
        return logs

    def test_defaults_pass(self):
        logs = self._check(f"1{NBSP}Mo", f"50{NBSP}Mo")
        self.assertTrue(any("1 Mo" in line and "50 Mo" in line for line in logs), logs)

    def test_a_changed_value_skips(self):
        with self.assertRaises(ScenarioSkipped) as cm:
            self._check("2 Mo", "50 Mo")
        self.assertIn("2 Mo", str(cm.exception))

    def test_an_unreadable_value_skips(self):
        with self.assertRaises(ScenarioSkipped):
            self._check("", "50 Mo")


class ReceiveCheckTest(unittest.TestCase):
    def _check(self, d: Screens):
        m = nfc_transfer_ui
        logs: list[str] = []
        ctx = mock.Mock(device=d, log=logs.append)
        with (
            mock.patch.object(m, "time", Clock()),
            mock.patch.object(m, "open_hub", lambda dev: parse_dump(hub_xml())),
            mock.patch.object(m.app, "tap_in_view"),
        ):
            m.check_receive(ctx)
        return logs

    def test_approach_that_stays_passes_and_back_leaves(self):
        approach = receive_xml(nfc_transfer_ui.APPROACH)
        d = Screens([receive_xml(), approach], [hub_xml()])
        logs = self._check(d)
        self.assertEqual(d.backs, 1)
        self.assertTrue(logs)

    def test_permission_request_after_approach_skips(self):
        d = Screens([receive_xml(nfc_transfer_ui.APPROACH), PERMISSION_XML])
        with self.assertRaises(ScenarioSkipped):
            self._check(d)
        self.assertEqual(d.backs, 1)

    def test_approach_replaced_by_a_failure_fails(self):
        failure = fr_value("nfc_transfer.failure.nfc_off")
        d = Screens([receive_xml(nfc_transfer_ui.APPROACH), receive_xml(failure)])
        with self.assertRaises(UiError) as cm:
            self._check(d)
        self.assertIn(failure, str(cm.exception))
        self.assertEqual(d.backs, 0)


class ClosePickerTest(unittest.TestCase):
    def _close(self, d: Screens):
        with mock.patch.object(nfc_transfer_ui, "time", Clock()):
            nfc_transfer_ui.close_picker(d)

    def test_backs_until_the_send_screen_returns(self):
        d = Screens([PICKER_XML], [PICKER_XML], [PICKER_XML], [SEND_XML])
        self._close(d)
        self.assertEqual(d.backs, 3)

    def test_bounded_and_names_the_window_in_front(self):
        d = Screens([PICKER_XML])
        with self.assertRaises(UiError) as cm:
            self._close(d)
        self.assertEqual(d.backs, nfc_transfer_ui.PICKER_BACKS)
        self.assertIn("com.android.documentsui", str(cm.exception))

    def test_stops_when_back_leaves_the_send_screen(self):
        d = Screens([PICKER_XML], [hub_xml()])
        with self.assertRaises(UiError):
            self._close(d)
        self.assertEqual(d.backs, 1)


class RunTest(unittest.TestCase):
    def test_runs_every_check_then_prints_the_manual_list(self):
        m = nfc_transfer_ui
        ctx = Context(m.NAME, RecordingDevice(), {"_path": ""})
        with (
            mock.patch.object(m, "check_hub", lambda c: None),
            mock.patch.object(m, "check_receive", lambda c: None),
            mock.patch.object(m, "check_settings", lambda c: None),
            mock.patch.object(m, "check_send", lambda c: None),
            mock.patch("builtins.print"),
        ):
            m.run(ctx)
        self.assertEqual([r.name for r in ctx.results], list(m.CHECKS))
        self.assertEqual([r.status for r in ctx.results], [PASS] * len(m.CHECKS))
        self.assertEqual(ctx.manual_items, [fr for fr, _ in m.MANUAL])


if __name__ == "__main__":
    unittest.main()
