"""Offline tests of the QR code scenario (qr_generate), its helpers and Android's share chooser: no phone, no adb.

The fixtures are screens shaped like a phone's dumps, holding only
invented texts (« UIA QR essai », the network « UIA-QR-essai »); the
apps the share chooser lists are renamed « Appli A », « Appli B »…
"""

from __future__ import annotations

import contextlib
import io
import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import RecordingDevice, dump, node  # noqa: E402

from scenarios import DEFAULT, SCENARIOS, qr_generate  # noqa: E402
from uia import android, qr  # noqa: E402
from uia.device import KEYCODE_BACK  # noqa: E402
from uia.errors import UiError, UiTimeout  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402
from uia.runner import FAIL, SKIP, CheckResult, Context  # noqa: E402

FIXTURES = ROOT / "tests" / "fixtures"
BUTTON = "android.widget.Button"
BACK = ("shell", "input", "keyevent", str(KEYCODE_BACK))


def fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


# The output of the text « UIA QR essai » with its share sheet open (a DOM read);
# the Wi-Fi editor of step 2, empty; the native Wi-Fi password question;
# Android's share chooser of a text.
SHEET = fixture("qr_output_share_sheet.xml")
WIFI_EDITOR = fixture("qr_wifi_editor.xml")
QUESTION = fixture("qr_wifi_question.xml")
CHOOSER = fixture("share_chooser.xml")


class Screens(RecordingDevice):
    """A RecordingDevice of the dumped phone's size whose dumps are the given XML texts, in turn, then the last."""

    def __init__(self, *dumps: str):
        super().__init__()
        self.dumps = list(dumps)

    def screen_size(self):
        return 1440, 2712

    def dump(self, retries=3):
        return parse_dump(self.dumps.pop(0) if len(self.dumps) > 1 else self.dumps[0])

    def gestures(self):
        return [c for c in self.calls if c[1:3] in (("input", "tap"), ("input", "swipe")) or c == BACK]


@contextlib.contextmanager
def no_wait():
    """Sleeps return at once in the helpers that poll."""
    with (
        mock.patch.object(qr.time, "sleep", lambda s: None),
        mock.patch.object(android.time, "sleep", lambda s: None),
    ):
        yield


class RegistrationTest(unittest.TestCase):
    def test_registered_and_run_by_default(self):
        self.assertIs(SCENARIOS["qr_generate"], qr_generate)
        self.assertFalse(getattr(qr_generate, "SEMI_AUTOMATIC", False))
        self.assertIn("qr_generate", DEFAULT)

    def test_listed(self):
        out = subprocess.run(
            [sys.executable, str(ROOT / "run.py"), "--list"], capture_output=True, text=True, timeout=60
        )
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("qr_generate", out.stdout)


class OutputTest(unittest.TestCase):
    def test_summary_is_label_then_size(self):
        self.assertEqual(qr.output_summary(parse_dump(SHEET)), ("Texte · UIA QR essai", 12))
        self.assertIsNone(qr.output_summary(parse_dump(dump(node("QR code prêt")))))

    def test_gauge_rows_run_together(self):
        nodes = parse_dump(
            dump(
                node("✓v10 · se lit de loin213 o"),
                node("✓v15412 o"),
                node("✕v20666 o"),
                node("✕v25 · maximum997 o"),
                node("Place utilisée"),
            )
        )
        self.assertEqual(
            qr.gauge_tiers(nodes),
            [(True, "v10 · se lit de loin"), (True, "v15"), (False, "v20"), (False, "v25 · maximum")],
        )
        self.assertEqual(qr.gauge_tiers(parse_dump(dump(node("v15412 o"), node("✓v99 o")))), [])

    def test_sheet_buttons_in_order(self):
        nodes = parse_dump(SHEET)
        self.assertEqual(qr.share_sheet_buttons(nodes), ["Annuler", "En image QR", "En texte"])
        self.assertEqual(qr.share_sheet_button(nodes, qr.SHARE_TEXT).bounds, (991, 2443, 1381, 2597))
        # The output's own « Partager » comes before the sheet's heading: never one of its buttons
        self.assertIsNone(qr.share_sheet_button(nodes, qr.SHARE))
        self.assertEqual(qr.share_sheet_buttons(parse_dump(dump(node("Partager", cls=BUTTON)))), [])

    def test_sheet_button_tapped_where_shown_over_the_navigation(self):
        # The sheet lies over the app's navigation bar: no swipe, one tap at the button's centre
        closed = SHEET.replace('text="Partager ce contenu"', 'text=""')
        d = Screens(SHEET, closed)
        with no_wait():
            qr.tap_sheet(d, qr.SHARE_CANCEL)
        self.assertEqual(d.gestures(), [("shell", "input", "tap", "248", "2520")])

    def test_sheet_left_open_fails(self):
        d = Screens(SHEET)
        clock = iter(range(0, 100, 5))
        with no_wait(), mock.patch.object(qr.time, "monotonic", lambda: float(next(clock))):
            with self.assertRaises(UiTimeout):
                qr.tap_sheet(d, qr.SHARE_CANCEL)

    def test_history_rows_by_badge_and_title(self):
        nodes = parse_dump(
            dump(
                node("2026-01-02 10 h 00 QR généré Texte · UIA QR essai", cls=BUTTON),
                node("2026-01-02 09 h 00 QR lu Texte · UIA QR essai", cls=BUTTON),
                node("2026-01-02 08 h 00 QR généré Wi-Fi · UIA-QR-essai", cls=BUTTON),
                node("QR généré UIA QR essai"),
            )
        )
        self.assertEqual(len(qr.history_rows(nodes, qr.BADGE_MADE, "UIA QR essai")), 1)
        self.assertEqual(len(qr.history_rows(nodes, qr.BADGE_READ, "UIA QR essai")), 1)
        self.assertEqual(len(qr.history_rows(nodes, qr.BADGE_MADE, "UIA-QR-essai")), 1)
        self.assertEqual(qr.history_rows(nodes, qr.BADGE_MADE, "UIA QR autre"), [])


class WifiEditorTest(unittest.TestCase):
    def test_fields_after_their_labels(self):
        nodes = parse_dump(WIFI_EDITOR)
        self.assertEqual(qr.ssid_field(nodes).bounds, (112, 149, 1328, 303))
        self.assertEqual(qr.password_field(nodes).bounds, (112, 717, 1153, 871))
        # The summary row « Mot de passe•••••• » is not the label
        self.assertIsNone(
            qr.password_field(parse_dump(dump(node("Mot de passe••••••"), node(cls="android.widget.EditText"))))
        )


class PasswordQuestionTest(unittest.TestCase):
    def test_question_read(self):
        title, message = qr.wifi_question(parse_dump(QUESTION))
        self.assertEqual(title, qr.WIFI_INCLUDE_TITLE)
        self.assertEqual(message, qr.WIFI_INCLUDE_MESSAGE.format(ssid="UIA-QR-essai"))
        self.assertIsNone(qr.wifi_question(parse_dump(SHEET)))

    def test_leave_out_taps_the_negative_button(self):
        d = Screens(QUESTION)
        with no_wait():
            message = qr.leave_out_password(d, "UIA-QR-essai")
        self.assertIn("UIA-QR-essai", message)
        self.assertEqual(d.gestures(), [("shell", "input", "tap", "883", "1596")])  # RETIRER, never INCLURE

    def test_question_for_another_network_is_cancelled(self):
        d = Screens(QUESTION)
        with no_wait(), self.assertRaises(UiError) as caught:
            qr.leave_out_password(d, "UIA-QR-autre")
        self.assertEqual(d.gestures(), [BACK])
        self.assertIn("UIA-QR-autre", str(caught.exception))

    def test_another_dialog_is_cancelled_by_back(self):
        other = dump(
            node("Secret dans le QR code", rid="android:id/alertTitle"),
            node("Ce QR contient un mot de passe ou un secret", rid="android:id/message"),
            node("OK", rid="android:id/button1", cls=BUTTON),
        )
        d = Screens(other)
        with no_wait(), self.assertRaises(UiError) as caught:
            qr.leave_out_password(d)
        self.assertEqual(d.gestures(), [BACK])
        self.assertIn("dialogue inattendu", str(caught.exception))


class ShareChooserTest(unittest.TestCase):
    def test_share_chooser_told_apart(self):
        self.assertTrue(android.is_share_chooser(parse_dump(CHOOSER)))
        self.assertFalse(android.is_share_chooser(parse_dump(SHEET)))
        self.assertFalse(android.is_share_chooser(parse_dump(QUESTION)))
        # Never taken for the « Continuer avec » chooser of an NFC card, which back answers elsewhere
        self.assertFalse(android.is_app_chooser(parse_dump(CHOOSER)))
        # The app's own ids never count
        own = dump(node(rid="android:id/chooser_header", pkg="ca.erplibre.home"))
        self.assertFalse(android.is_share_chooser(parse_dump(own)))

    def test_preview(self):
        self.assertEqual(android.share_preview(parse_dump(CHOOSER)), "UIA QR essai")
        self.assertEqual(android.share_preview(parse_dump(SHEET)), "")

    def test_closed_by_one_back_nothing_tapped(self):
        d = Screens(SHEET, CHOOSER, SHEET)
        with no_wait():
            shown = android.close_share_chooser(d)
        self.assertTrue(android.is_share_chooser(shown))
        self.assertEqual(d.gestures(), [BACK])

    def test_no_chooser_in_time_presses_nothing(self):
        d = Screens(SHEET)
        clock = iter(range(0, 100, 5))
        with no_wait(), mock.patch.object(android.time, "monotonic", lambda: float(next(clock))):
            with self.assertRaises(UiTimeout):
                android.close_share_chooser(d)
        self.assertEqual(d.gestures(), [])

    def test_chooser_that_stays_fails_after_one_back(self):
        d = Screens(CHOOSER)
        clock = iter(range(0, 100, 5))
        with no_wait(), mock.patch.object(android.time, "monotonic", lambda: float(next(clock))):
            with self.assertRaises(UiError) as caught:
                android.close_share_chooser(d)
        self.assertEqual(d.gestures(), [BACK])
        self.assertIn("reste ouvert", str(caught.exception))


class ScenarioTest(unittest.TestCase):
    """The checks' own decisions, the screens replaced."""

    def ctx(self):
        return Context("qr_generate", RecordingDevice(), {"_path": ""})

    def wifi(self, preview) -> None:
        """wifi_text_without_password, the chooser previewing preview(ssid)."""
        ctx = self.ctx()
        run_ = qr_generate.QrRun(ctx)
        preview = preview(run_.ssid)
        output = parse_dump(dump(node(f"Wi-Fi · {run_.ssid} · 63 octets")))
        chooser = dump(node(preview, rid="android:id/content_preview_text", pkg="android"))
        with (
            mock.patch.object(qr_generate.app, "reset_to_home", lambda d: None),
            mock.patch.object(qr, "open_generator", lambda d, writer, home=None: None),
            mock.patch.object(qr, "fill_wifi", lambda d, ssid, password, nodes=None: None),
            mock.patch.object(qr, "show", lambda d: output),
            mock.patch.object(qr, "open_share_sheet", lambda d: None),
            mock.patch.object(qr, "tap_sheet", lambda d, label: None),
            mock.patch.object(qr, "leave_out_password", lambda d, ssid=None: "question"),
            mock.patch.object(android, "close_share_chooser", lambda d: parse_dump(chooser)),
            mock.patch.object(
                ctx.device, "wait_dump", lambda timeout=15, **c: parse_dump(dump(node("Plein écran", cls=BUTTON)))
            ),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            run_.wifi_text_without_password()

    def test_text_shared_without_the_password_passes(self):
        self.wifi(lambda ssid: f"WIFI:T:WPA;S:{ssid};P:;H:false;;")
        self.wifi(lambda ssid: "")  # a chooser that previews nothing

    def test_text_keeping_the_password_fails(self):
        with self.assertRaises(UiError) as caught:
            self.wifi(lambda ssid: f"WIFI:T:WPA;S:{ssid};P:{qr_generate.WIFI_PASSWORD};;")
        self.assertIn("mot de passe", str(caught.exception))

    def test_text_without_the_network_fails(self):
        with self.assertRaises(UiError) as caught:
            self.wifi(lambda ssid: "WIFI:T:WPA;S:UIA-QR-autre;P:;;")
        self.assertIn("n'a pas le réseau", str(caught.exception))

    def test_history_skipped_without_a_qr_code_made(self):
        ctx = self.ctx()
        ctx.results = [CheckResult("qr_generate", "texte_jauge_plein_ecran", FAIL)]
        with contextlib.redirect_stdout(io.StringIO()):
            result = ctx.check("historique_qr_genere", qr_generate.QrRun(ctx).history)
        self.assertEqual(result.status, SKIP)
        self.assertEqual(ctx.device.calls, [])

    def test_texts_are_typable_and_share_their_stamp(self):
        run_ = qr_generate.QrRun(self.ctx())
        self.assertTrue(run_.text.startswith("UIA QR "))
        self.assertEqual(run_.ssid, run_.text.replace("UIA QR ", "UIA-QR-"))
        for text in (run_.text, run_.ssid, qr_generate.WIFI_PASSWORD):
            self.assertTrue(text.isascii() and text.isprintable(), text)
        self.assertGreaterEqual(len(qr_generate.WIFI_PASSWORD), 8)


class NeverSharesTest(unittest.TestCase):
    def test_no_tap_that_sends_prints_or_writes(self):
        sources = [
            (p, p.read_text(encoding="utf-8")) for p in (ROOT / "scenarios" / "qr_generate.py", ROOT / "uia" / "qr.py")
        ]
        for path, source in sources:
            found = [
                w
                for w in ("qr.PRINT", "TO_NFC)", "WIFI_INCLUDE)", "SHARE_IMAGE)", "Supprimer", "button1")
                if w in source
            ]
            self.assertEqual(found, [], path.name)


if __name__ == "__main__":
    unittest.main()
