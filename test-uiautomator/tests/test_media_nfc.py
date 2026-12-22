"""Offline tests of the media_nfc scenario and its helpers: no phone, no adb.

The screens are invented dumps of the QR output; the adb outputs
(``am start``, ``logcat``, ``dumpsys``) are invented texts written here,
shaped like what the phone prints. The labels are checked against
src/i18n/fr.ts, so a renamed string fails here before a run.
"""

from __future__ import annotations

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
from test_media_library import STAMP, FakeContext, box, fr_value  # noqa: E402
from test_media_player import sessions  # noqa: E402

from scenarios import DEFAULT, SCENARIOS  # noqa: E402
from scenarios import media_nfc as scenario  # noqa: E402
from uia import media_library, media_nfc  # noqa: E402
from uia.errors import ScenarioSkipped, UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

PKG = "ca.erplibre.home"
ALBUM = f"UIA media {STAMP}"
MARK = "12-22 15:00:00.000"

STARTED = "Starting: Intent { act=android.nfc.action.NDEF_DISCOVERED cmp=ca.erplibre.home/.media.MediaTagActivity }\n"
NOT_EXPORTED = (
    STARTED + "java.lang.SecurityException: Permission Denial: starting Intent { act=android.nfc.action.NDEF_DISCOVERED"
    " cmp=ca.erplibre.home/.media.MediaTagActivity } from null (pid=1000, uid=2000) not exported from uid 10002\n"
)
MISSING = STARTED + "Error type 3\nError: Activity class {ca.erplibre.home/.media.MediaTagActivity} does not exist.\n"


def crash(process: str) -> str:
    """A ``logcat -s AndroidRuntime`` text holding one fatal exception of process."""
    return (
        "--------- beginning of crash\n"
        "12-22 15:00:01.000  4321  4321 E AndroidRuntime: FATAL EXCEPTION: main\n"
        f"12-22 15:00:01.000  4321  4321 E AndroidRuntime: Process: {process}, PID: 4321\n"
        "12-22 15:00:01.000  4321  4321 E AndroidRuntime: java.lang.IllegalStateException: example\n"
    )


def focus(component: str) -> str:
    """A WINDOW_FOCUS_COMMAND output whose focused window is component's."""
    return (
        f"  Window #3 Window{{a1b2c3 u0 {component}}}:\n"
        "    mAttrs={(0,0)(fillxfill) sim={adjust=resize} ty=BASE_APPLICATION fmt=TRANSLUCENT}\n"
        f"  mCurrentFocus=Window{{a1b2c3 u0 {component}}}\n"
    )


LAUNCHER = focus("com.example.launcher/com.example.launcher.Home")


class LabelsTest(unittest.TestCase):
    def test_labels_are_the_app_strings(self):
        self.assertEqual(media_nfc.WRITER_MEDIA, fr_value("nfc.writer.media.label"))
        self.assertEqual(media_nfc.QR_LABEL, fr_value("media.album.card_qr"))

    def test_ids_are_the_album_page_ones(self):
        page = (ROOT.parent / "src" / "components" / "media" / "album" / "media_album_component.ts").read_text(
            encoding="utf-8"
        )
        self.assertIn(f'id="{media_nfc.QR_ID}"', page)


class ForgedIntentTest(unittest.TestCase):
    def test_names_the_activity_and_carries_no_extra(self):
        cmd = media_nfc.forged_intent_cmd()
        self.assertEqual(cmd, ["am", "start", "-n", media_nfc.ACTIVITY, "-a", "android.nfc.action.NDEF_DISCOVERED"])
        self.assertEqual(media_nfc.ACTIVITY, "ca.erplibre.home/.media.MediaTagActivity")
        for flag in ("--es", "--ei", "--ez", "--esa", "--eu", "-e", "-d"):
            self.assertNotIn(flag, cmd)

    def test_the_activity_is_the_manifest_one(self):
        manifest = (ROOT.parent / "android" / "app" / "src" / "main" / "AndroidManifest.xml").read_text(
            encoding="utf-8"
        )
        self.assertIn('android:name=".media.MediaTagActivity"', manifest)

    def test_start_error(self):
        self.assertIsNone(media_nfc.start_error(STARTED))
        self.assertIsNone(
            media_nfc.start_error(
                STARTED + "Warning: Activity not started, its current task has been brought to the front\n"
            )
        )
        self.assertIn("Permission Denial", media_nfc.start_error(NOT_EXPORTED))
        self.assertEqual(media_nfc.start_error(MISSING), "Error type 3")
        self.assertEqual(media_nfc.start_error(""), "")


class CrashTest(unittest.TestCase):
    def test_a_fatal_exception_of_the_app(self):
        self.assertTrue(media_nfc.crashed(crash(PKG), PKG))
        self.assertTrue(media_nfc.crashed(crash(f"{PKG}:remote"), PKG))

    def test_another_process_or_nothing(self):
        self.assertFalse(media_nfc.crashed(crash("com.example.other"), PKG))
        self.assertFalse(media_nfc.crashed(crash(f"{PKG}.example"), PKG))
        self.assertFalse(media_nfc.crashed("", PKG))
        self.assertFalse(media_nfc.crashed("--------- beginning of main\n", PKG))

    def test_the_log_is_read_from_the_mark(self):
        self.assertEqual(
            media_nfc.crash_log_cmd(MARK), ["logcat", "-d", "-s", "AndroidRuntime", "-t", "'12-22 15:00:00.000'"]
        )


class MainScreenTest(unittest.TestCase):
    def test_main_activity_focused(self):
        self.assertTrue(media_nfc.main_screen_focused(focus(f"{PKG}/{PKG}.MainActivity")))
        self.assertTrue(media_nfc.main_screen_focused(focus(f"{PKG}/.MainActivity")))

    def test_another_window(self):
        self.assertFalse(media_nfc.main_screen_focused(LAUNCHER))
        self.assertFalse(media_nfc.main_screen_focused(focus(f"{PKG}/{PKG}.media.MediaTagActivity")))
        self.assertFalse(media_nfc.main_screen_focused("  mCurrentFocus=null\n"))
        self.assertFalse(media_nfc.main_screen_focused(""))


class QrCaptionTest(unittest.TestCase):
    def test_the_summary_label(self):
        nodes = parse_dump(
            dump(
                node("QR code prêt"),
                node(rid="", cls="android.widget.Image", desc=f"Média · {ALBUM}"),
                node(f"Média · {ALBUM} · 117 octets"),
            )
        )
        self.assertEqual(media_nfc.qr_caption(nodes), f"Média · {ALBUM}")
        self.assertTrue(media_nfc.qr_image_shown(nodes, f"Média · {ALBUM}"))

    def test_without_an_output(self):
        nodes = parse_dump(dump(node("QR code prêt"), node(f"Média · {ALBUM}")))
        self.assertIsNone(media_nfc.qr_caption(nodes))
        self.assertFalse(media_nfc.qr_image_shown(nodes, f"Média · {ALBUM}"))

    def test_the_image_named_by_its_text(self):
        nodes = parse_dump(dump(node(f"Média · {ALBUM}", cls="android.widget.Image")))
        self.assertTrue(media_nfc.qr_image_shown(nodes, f"Média · {ALBUM}"))
        self.assertFalse(media_nfc.qr_image_shown(nodes, "Média · UIA media 20260101-120001"))


class PhoneShell(RecordingDevice):
    """A RecordingDevice answering each shell command from answers, keyed by its first words."""

    def __init__(self, answers: dict[str, str]):
        super().__init__()
        self.answers = answers

    def shell(self, *args, timeout=30, check=True):
        self.calls.append(("shell", *args))
        line = " ".join(args)
        for start, answer in self.answers.items():
            if line.startswith(start):
                return answer
        return ""


def phone(overrides: dict[str, str] | None = None) -> PhoneShell:
    """A phone where the forged intent starts the activity, nothing plays, nothing crashes, the launcher shows."""
    answers = {
        "date": MARK + "\n",
        "am start": STARTED,
        "dumpsys media_session": sessions("3", "2"),
        "logcat": "--------- beginning of main\n",
        "dumpsys window": LAUNCHER,
    }
    answers.update(overrides or {})
    return PhoneShell(answers)


class ForgedIntentCheckTest(unittest.TestCase):
    """intention_forgee: the activity starts, nothing plays, nothing crashes, the main screen stays closed."""

    def run_check(self, d: PhoneShell) -> FakeContext:
        ctx = FakeContext(d)
        clock = iter(range(0, 10_000))
        with (
            mock.patch("time.monotonic", side_effect=lambda: next(clock)),
            mock.patch("time.sleep"),
            mock.patch.object(scenario.app, "reset_to_home"),
        ):
            scenario.MediaNfcRun(ctx).forged_intent()
        return ctx

    def test_passes_and_sends_only_the_forged_intent(self):
        d = phone()
        ctx = self.run_check(d)
        shells = [c[1:] for c in d.calls if c[0] == "shell"]
        self.assertEqual(shells[0], ("am", "force-stop", PKG))
        starts = [c for c in shells if c[:2] == ("am", "start")]
        self.assertEqual(starts[0], tuple(media_nfc.forged_intent_cmd()))
        self.assertIn(("logcat", "-d", "-s", "AndroidRuntime", "-t", f"'{MARK}'"), shells)
        self.assertTrue(ctx.lines[-1].startswith("✓"))

    def test_an_activity_not_started_fails(self):
        with self.assertRaises(UiError):
            self.run_check(phone({"am start": NOT_EXPORTED}))

    def test_a_session_playing_fails(self):
        with self.assertRaises(UiError):
            self.run_check(phone({"dumpsys media_session": sessions("2", "3")}))

    def test_a_crash_fails(self):
        with self.assertRaises(UiError):
            self.run_check(phone({"logcat": crash(PKG)}))

    def test_the_main_screen_opened_fails(self):
        with self.assertRaises(UiError):
            self.run_check(phone({"dumpsys window": focus(f"{PKG}/{PKG}.MainActivity")}))


class QrCardGuardTest(unittest.TestCase):
    """carte_qr writes nothing on the phone unless the phone source reads on."""

    def run_with_box(self, box_xml: str) -> tuple[RecordingDevice, FakeContext, scenario.MediaNfcRun]:
        d = RecordingDevice()
        ctx = FakeContext(d)
        run = scenario.MediaNfcRun(ctx)
        with (
            mock.patch.object(media_library, "open_roots", return_value=parse_dump(dump(box_xml))),
            self.assertRaises(ScenarioSkipped),
        ):
            run.qr_card()
        return d, ctx, run

    def test_source_off_skips_and_pushes_nothing(self):
        d, ctx, run = self.run_with_box(box(True, checked=False))
        self.assertEqual(d.calls, [])
        self.assertIn("activer une fois", ctx.manual_items[0])
        self.assertIsNone(run.path)

    def test_unreadable_box_skips_and_pushes_nothing(self):
        d, ctx, _ = self.run_with_box(box(checkable=False))
        self.assertEqual(d.calls, [])
        self.assertIn("lecture DOM", ctx.manual_items[0])

    def test_put_back_without_an_album_touches_nothing(self):
        d = RecordingDevice()
        ctx = FakeContext(d)
        scenario.MediaNfcRun(ctx).put_back()
        self.assertEqual(d.calls, [])
        self.assertEqual(ctx.manual_items, [])


class ScenarioTest(unittest.TestCase):
    def test_registered_after_the_player_and_default(self):
        self.assertIs(SCENARIOS["media_nfc"], scenario)
        self.assertIn("media_nfc", DEFAULT)
        names = list(SCENARIOS)
        self.assertEqual(names.index("media_nfc"), names.index("media_player") + 1)

    def test_interface(self):
        self.assertEqual(scenario.NAME, "media_nfc")
        self.assertEqual(
            scenario.TITLE, ("Tags média : générateur, intention forgée", "Media tags: generator, forged intent")
        )
        self.assertEqual(scenario.CHECKS, ("carte_qr", "intention_forgee"))


if __name__ == "__main__":
    unittest.main()
