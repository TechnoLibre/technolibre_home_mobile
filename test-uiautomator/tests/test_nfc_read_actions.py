"""Offline tests of the semi-automatic scenario nfc_read_actions: no phone, no adb, no card.

The read of a Wi-Fi card (fixtures/nfc_read_wifi.xml) is an invented
screen shaped like the NFC tool's read view, read from the DOM; the
network « UIA-NFC-essai » is invented.
"""

from __future__ import annotations

import contextlib
import dataclasses
import io
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import RecordingDevice, dump, node  # noqa: E402

from scenarios import DEFAULT, SCENARIOS, nfc_card, nfc_read_actions  # noqa: E402
from uia import android, app, console, nfc, qr  # noqa: E402
from uia.errors import UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402
from uia.runner import FAIL, PASS, SKIP, Context  # noqa: E402

READ = (ROOT / "tests" / "fixtures" / "nfc_read_wifi.xml").read_text(encoding="utf-8")
SSID = "UIA-NFC-essai"
BUTTON = "android.widget.Button"


class RegistrationTest(unittest.TestCase):
    def test_semi_automatic_and_left_out_of_the_default(self):
        self.assertIs(SCENARIOS["nfc_read_actions"], nfc_read_actions)
        self.assertTrue(nfc_read_actions.SEMI_AUTOMATIC)
        self.assertNotIn("nfc_read_actions", DEFAULT)

    def test_the_preparation_comes_first(self):
        self.assertEqual(nfc_read_actions.CHECKS[0], "preparer_carte")


class GateTest(unittest.TestCase):
    def run_steps(
        self, config: dict[str, str], failing: str = ""
    ) -> tuple[list[str], dict[str, str], RecordingDevice, str]:
        called: list[str] = []

        def make(name):
            def step(self):
                called.append(name)
                if name == failing:
                    raise UiError("invented failure")

            return step

        d = RecordingDevice()
        out = io.StringIO()
        cls = nfc_read_actions.WifiCardRun
        with (
            mock.patch.object(cls, "prepare", make("prepare")),
            mock.patch.object(cls, "write", make("write")),
            mock.patch.object(cls, "read", make("read")),
            mock.patch.object(cls, "share", make("share")),
            mock.patch.object(cls, "to_qr", make("to_qr")),
            contextlib.redirect_stdout(out),
        ):
            ctx = Context("nfc_read_actions", d, {"_path": "", **config})
            nfc_read_actions.run(ctx)
        return called, {r.name: r.status for r in ctx.results}, d, out.getvalue()

    def test_off_skips_every_check_without_touching_the_phone(self):
        for config in ({}, {"UIA_NFC_CARD": "0"}, {"UIA_NFC_CARD": "non"}):
            called, status, d, out = self.run_steps(config)
            self.assertEqual(called, [], config)
            self.assertEqual(status, dict.fromkeys(nfc_read_actions.CHECKS, SKIP), config)
            self.assertEqual(d.calls, [], config)
            self.assertIn("UIA_NFC_CARD", out)
            self.assertNotIn(console.CARD, out)

    def test_on_runs_the_steps_in_order(self):
        called, status, _, _ = self.run_steps({"UIA_NFC_CARD": "1"})
        self.assertEqual(called, ["prepare", "write", "read", "share", "to_qr"])
        self.assertEqual(status, dict.fromkeys(nfc_read_actions.CHECKS, PASS))

    def test_a_failed_step_skips_the_next(self):
        called, status, _, _ = self.run_steps({"UIA_NFC_CARD": "1"}, failing="read")
        self.assertEqual(called, ["prepare", "write", "read"])
        self.assertEqual(status["lire_carte"], FAIL)
        self.assertEqual(status["partager_sans_mot_de_passe"], SKIP)
        self.assertEqual(status["generer_un_qr"], SKIP)


class ReadViewTest(unittest.TestCase):
    def test_read_shown_by_the_network_outside_a_field(self):
        nodes = parse_dump(READ)
        self.assertTrue(nfc_read_actions.read_shown(nodes, SSID))
        self.assertFalse(nfc_read_actions.read_shown(nodes, "UIA-NFC-autre"))
        # The hidden write panel's field holds the same network: alone, it is no read
        field_only = dump(node(SSID, cls="android.widget.EditText"), node(nfc_read_actions.READ_TO_QR, cls=BUTTON))
        self.assertFalse(nfc_read_actions.read_shown(parse_dump(field_only), SSID))
        self.assertFalse(nfc_read_actions.read_shown(parse_dump(dump(node(SSID))), SSID))

    def test_secret_warning_names_the_wifi_password_alone(self):
        self.assertEqual(
            nfc_read_actions.SECRET_WARNING.format(keys=nfc_read_actions.WIFI_SECRET),
            "Ce contenu semble contenir des secrets : mot de passe Wi-Fi. "
            "Quiconque approche la carte peut les lire. Continuer ?",
        )

    def test_arm_accepts_that_warning_only(self):
        ctx = Context("nfc_read_actions", RecordingDevice(), {"_path": ""})
        run_ = nfc_read_actions.WifiCardRun(ctx)
        confirmed: list[str] = []
        with (
            mock.patch.object(nfc_read_actions.app, "tap_in_view", lambda d, **c: None),
            mock.patch.object(nfc, "confirm_dialog", lambda d, expected, timeout=10: confirmed.append(expected)),
            mock.patch.object(nfc, "wait_approach", lambda d: None),
        ):
            run_.arm()
        self.assertEqual(confirmed, [nfc_read_actions.SECRET_WARNING.format(keys="mot de passe Wi-Fi")])

    def test_network_and_password_are_typable(self):
        run_ = nfc_read_actions.WifiCardRun(Context("nfc_read_actions", RecordingDevice(), {"_path": ""}))
        self.assertTrue(run_.ssid.startswith("UIA-NFC-"))
        for text in (run_.ssid, nfc_read_actions.WIFI_PASSWORD):
            self.assertTrue(text.isascii() and text.isprintable(), text)
        self.assertGreaterEqual(len(nfc_read_actions.WIFI_PASSWORD), 8)


class ShareStepTest(unittest.TestCase):
    """Step c on the read fixture, the sheet, question and chooser replaced."""

    def share(self, screen: str, preview: str = "") -> list[str]:
        ctx = Context("nfc_read_actions", RecordingDevice(), {"_path": ""})
        run_ = nfc_read_actions.WifiCardRun(ctx)
        run_.text = SSID
        ctx.device.dump = lambda retries=3: parse_dump(screen)
        done: list[str] = []
        chooser = parse_dump(dump(node(preview, rid="android:id/content_preview_text", pkg="android")))
        with (
            mock.patch.object(nfc, "scroll_into_view", lambda d, what, max_swipes=8, **c: None),
            mock.patch.object(qr, "open_share_sheet", lambda d, label: done.append(label) or parse_dump(SHEET)),
            mock.patch.object(qr, "tap_sheet", lambda d, label: done.append(label)),
            mock.patch.object(qr, "leave_out_password", lambda d, ssid=None: done.append(f"retirer {ssid}") or "q"),
            mock.patch.object(android, "close_share_chooser", lambda d: done.append("back") or chooser),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            nfc_read_actions.WifiCardRun.share.__wrapped__(run_)
        return done

    def test_text_without_the_password(self):
        done = self.share(READ, f"WIFI:T:WPA;S:{SSID};P:;;")
        self.assertEqual(done, ["Partager…", qr.SHARE_TEXT, f"retirer {SSID}", "back"])

    def test_password_in_the_shared_text_fails(self):
        with self.assertRaises(UiError):
            self.share(READ, f"WIFI:T:WPA;S:{SSID};P:{nfc_read_actions.WIFI_PASSWORD};;")

    def test_to_nfc_on_the_nfc_screen_fails(self):
        with_to_nfc = READ.replace(
            "</hierarchy>", node(qr.TO_NFC, cls=BUTTON, bounds="[98,2040][700,2190]") + "</hierarchy>"
        )
        with self.assertRaises(UiError) as caught:
            self.share(with_to_nfc)
        self.assertIn(qr.TO_NFC, str(caught.exception))

    def test_without_generate_a_qr_fails(self):
        with self.assertRaises(UiError) as caught:
            self.share(READ.replace('text="Générer un QR"', 'text=""'))
        self.assertIn(nfc_read_actions.READ_TO_QR, str(caught.exception))


SHEET = (ROOT / "tests" / "fixtures" / "qr_output_share_sheet.xml").read_text(encoding="utf-8")


class ToQrStepTest(unittest.TestCase):
    def to_qr(self, ssid_read: str) -> None:
        ctx = Context("nfc_read_actions", RecordingDevice(), {"_path": ""})
        run_ = nfc_read_actions.WifiCardRun(ctx)
        run_.text = SSID
        nodes = parse_dump((ROOT / "tests" / "fixtures" / "qr_wifi_editor.xml").read_text(encoding="utf-8"))
        field = qr.ssid_field(nodes)
        filled = [dataclasses.replace(n, text=ssid_read) if n is field else n for n in nodes]
        offered = parse_dump(dump(node(qr.TO_NFC, cls=BUTTON)))[0]
        with (
            mock.patch.object(app, "tap_in_view", lambda d, **c: None),
            mock.patch.object(ctx.device, "wait_dump", lambda timeout=15, **c: filled),
            mock.patch.object(qr, "show", lambda d: []),
            mock.patch.object(nfc, "scroll_into_view", lambda d, what, max_swipes=8, **c: offered),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            nfc_read_actions.WifiCardRun.to_qr.__wrapped__(run_)

    def test_generator_holds_the_network(self):
        self.to_qr(SSID)

    def test_generator_without_the_network_fails(self):
        with self.assertRaises(UiError) as caught:
            self.to_qr("")
        self.assertIn("ne reprend pas le réseau", str(caught.exception))


class NeverDestructiveTest(unittest.TestCase):
    def test_no_lock_erase_connect_copy_or_include(self):
        source = (ROOT / "scenarios" / "nfc_read_actions.py").read_text(encoding="utf-8")
        code = source.split('"""', 2)[2]  # the module docstring names what is never tapped
        found = [
            w
            for w in ("Verrouiller", "Effacer", "Se connecter", "Copier le mot", "WIFI_INCLUDE", "armLock")
            if w in code
        ]
        self.assertEqual(found, [])

    def test_shares_nfc_cards_gate(self):
        self.assertIs(nfc_read_actions.nfc_card, nfc_card)


if __name__ == "__main__":
    unittest.main()
