"""Offline tests of the round trip by the home screen that answers an unreadable window: no phone, no adb.

ScriptedPhone answers each ``uiautomator dump`` from a list, so a test
says which reads come back « null root node » and which succeed, and
reads the adb calls in the order they were made. The screens and the
card text are invented.
"""

from __future__ import annotations

import contextlib
import io
import itertools
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import dump, node  # noqa: E402

from scenarios import chat_push, nfc_card  # noqa: E402
from uia import app, lang, nfc  # noqa: E402
from uia.device import ACTIVITY, PACKAGE, Device  # noqa: E402
from uia.errors import AdbError, UiError  # noqa: E402
from uia.runner import Context  # noqa: E402

NULL_ROOT = "ERROR: null root node returned by UiTestAutomationBridge."
NOT_IDLE = "ERROR: could not get idle state."
DUMPED = "UI hierchary dumped to: /sdcard/uia_dump.xml"
DUMP_CALL = ("shell", "uiautomator", "dump", "/sdcard/uia_dump.xml", "2>&1")
HOME_KEY = ("shell", "input", "keyevent", "3")
FROM_ICON = ("shell", "monkey", "-p", PACKAGE, "-c", "android.intent.category.LAUNCHER", "1")
FORCE_STOP = ("shell", "am", "force-stop", PACKAGE)
LAUNCH = ("shell", "am", "start", "-n", ACTIVITY)
RECOVERY_LINE = "    🔄 fenêtre illisible (null root node) : aller-retour par l'accueil\n"
EMPTY = dump()


class ScriptedPhone(Device):
    """A Device whose dumps answer in turn from answers; a successful one reads screen().

    answers holds what each ``uiautomator dump`` prints (NULL_ROOT,
    NOT_IDLE or DUMPED); once it is spent, every dump answers its last
    item. screen() gives the XML a successful dump reads. Every adb call
    is recorded in calls, and every reported line in reported.
    """

    def __init__(self, answers: list[str], screen=lambda: EMPTY):
        super().__init__(serial="FAKE")
        self.answers = list(answers)
        self.screen = screen
        self.calls: list[tuple[str, ...]] = []
        self.reported: list[str] = []
        self.report = self.reported.append

    def adb(self, *args, timeout=30, check=True):
        self.calls.append(args)
        if args == DUMP_CALL:
            answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
            return (answer + "\n").encode()
        if args[:2] == ("exec-out", "cat"):
            return self.screen().encode()
        return b""

    def screen_state(self):
        return True, False

    def round_trips(self) -> int:
        return self.calls.count(HOME_KEY)


@contextlib.contextmanager
def no_wait():
    """Sleeps return at once; the clock advances one second per read. Records the sleeps."""
    clock = itertools.count(0)
    slept: list[float] = []
    with (
        mock.patch("time.sleep", slept.append),
        mock.patch("time.monotonic", lambda: float(next(clock))),
    ):
        yield slept


class RecoverTest(unittest.TestCase):
    def setUp(self):
        lang.reset()
        self.addCleanup(lang.reset)

    def test_null_root_then_success_after_one_round_trip(self):
        d = ScriptedPhone([NULL_ROOT, NULL_ROOT, NULL_ROOT, DUMPED], lambda: dump(node("lu")))
        with no_wait() as slept:
            nodes = d.dump()
        self.assertEqual([n.text for n in nodes], ["lu"])
        self.assertEqual(
            d.calls,
            [DUMP_CALL] * 3 + [HOME_KEY, FROM_ICON, DUMP_CALL, ("exec-out", "cat", "/sdcard/uia_dump.xml")],
        )
        self.assertEqual(slept[3:5], [1.5, 2.0])
        self.assertEqual(d.reported, [RECOVERY_LINE.strip()])

    def test_the_recovery_line_is_printed_once_indented(self):
        d = ScriptedPhone([NULL_ROOT, NULL_ROOT, NULL_ROOT, DUMPED])
        d.report = Device(serial="FAKE").report
        out = io.StringIO()
        with no_wait(), contextlib.redirect_stdout(out):
            d.dump()
        self.assertEqual(out.getvalue(), RECOVERY_LINE)

    def test_recovery_line_in_english(self):
        lang.set_lang("en")
        d = ScriptedPhone([NULL_ROOT, NULL_ROOT, NULL_ROOT, DUMPED])
        with no_wait():
            d.dump()
        self.assertEqual(d.reported, ["🔄 unreadable window (null root node): round trip by the home screen"])

    def test_null_root_that_stays_is_explained_after_one_round_trip(self):
        d = ScriptedPhone([NULL_ROOT])
        with no_wait(), self.assertRaises(AdbError) as caught:
            d.dump()
        self.assertEqual(d.calls, [DUMP_CALL] * 3 + [HOME_KEY, FROM_ICON] + [DUMP_CALL] * 3)
        self.assertEqual(len(d.reported), 1)
        self.assertIn("Android n'a renvoyé aucune fenêtre lisible", str(caught.exception))
        self.assertIn(NULL_ROOT, str(caught.exception))

    def test_idle_state_failure_makes_no_round_trip(self):
        d = ScriptedPhone([NOT_IDLE])
        with no_wait(), self.assertRaises(AdbError) as caught:
            d.dump()
        self.assertEqual(d.calls, [DUMP_CALL] * 3)
        self.assertEqual(d.reported, [])
        self.assertIn("ne se stabilise pas", str(caught.exception))

    def test_flag_off_makes_no_round_trip(self):
        d = ScriptedPhone([NULL_ROOT])
        d.recover_unreadable = False
        with no_wait(), self.assertRaises(AdbError):
            d.dump()
        self.assertEqual(d.round_trips(), 0)

    def test_recoveries_bound_the_round_trips_over_several_dumps(self):
        d = ScriptedPhone([NULL_ROOT])
        with no_wait(), d.recoveries(1):
            for _ in range(3):
                with self.assertRaises(AdbError):
                    d.dump()
        self.assertEqual(d.round_trips(), 1)
        self.assertIsNone(d.recoveries_left)
        with no_wait(), self.assertRaises(AdbError):
            d.dump()
        self.assertEqual(d.round_trips(), 2)

    def test_an_inner_bound_counts_against_the_enclosing_one(self):
        d = ScriptedPhone([NULL_ROOT])
        with no_wait(), d.recoveries(1):
            with d.recoveries(1), self.assertRaises(AdbError):
                d.dump()
            self.assertEqual(d.recoveries_left, 0)
            with d.recoveries(1), self.assertRaises(AdbError):
                d.dump()
        self.assertEqual(d.round_trips(), 1)

    def test_save_failure_keeps_the_screen_it_failed_on(self):
        d = ScriptedPhone([NULL_ROOT])
        with tempfile.TemporaryDirectory() as tmp, no_wait():
            d.out_dir = Path(tmp)
            d.save_failure("x")
        self.assertEqual(d.round_trips(), 0)
        self.assertTrue(d.recover_unreadable)


class ChatPushTest(unittest.TestCase):
    def test_checks_run_with_the_round_trip_off_then_it_comes_back(self):
        d = ScriptedPhone([DUMPED])
        seen = []
        with mock.patch.object(chat_push, "_run_checks", lambda ctx: seen.append(ctx.device.recover_unreadable)):
            chat_push.run(Context("chat_push", d, {"_path": ""}))
        self.assertEqual(seen, [False])
        self.assertTrue(d.recover_unreadable)


class NfcCardTest(unittest.TestCase):
    def setUp(self):
        lang.reset()
        self.addCleanup(lang.reset)

    def test_write_starts_from_a_stopped_app_launched_again(self):
        d = ScriptedPhone([DUMPED], lambda: dump(node(rid=app.HOME_ID)))
        ctx = Context("nfc_card", d, {"_path": ""})

        def stop(d, text, home=None):
            raise UiError("invented stop")

        with (
            no_wait(),
            mock.patch.object(nfc, "open_text_editor", stop),
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaisesRegex(UiError, "invented stop"),
        ):
            nfc_card.CardRun(ctx).write()
        self.assertEqual(d.calls[0], FORCE_STOP)
        self.assertEqual(d.calls[1], LAUNCH)

    def test_received_reads_the_card_after_a_round_trip(self):
        d = ScriptedPhone([])
        ctx = Context("nfc_card", d, {"_path": ""})
        run_ = nfc_card.CardRun(ctx)
        launcher = dump(node("Horloge", pkg="com.example.launcher"))
        received = dump(node(nfc.RECEIVED_HEADING), node(run_.text))
        screens = iter([launcher, received])
        d.screen = lambda: next(screens)
        d.answers = [DUMPED, NULL_ROOT, NULL_ROOT, NULL_ROOT, DUMPED, NOT_IDLE]
        d.report = Device(serial="FAKE").report
        out = io.StringIO()
        with (
            mock.patch.object(nfc_card.app, "reset_to_home", lambda d: []),
            mock.patch.object(nfc_card.chat, "home", lambda d: None),
            no_wait(),
            contextlib.redirect_stdout(out),
        ):
            run_.received()
        self.assertEqual(d.round_trips(), 1)
        self.assertEqual(d.calls.count(FROM_ICON), 1)
        self.assertIn(RECOVERY_LINE, out.getvalue())
        self.assertIn(f"« {nfc.RECEIVED_HEADING} » : « {run_.text} »", out.getvalue())
        self.assertIsNone(d.recoveries_left)

    def test_received_makes_one_round_trip_while_the_window_stays_unreadable(self):
        d = ScriptedPhone([NULL_ROOT])
        ctx = Context("nfc_card", d, {"_path": ""})
        with (
            mock.patch.object(nfc_card.app, "reset_to_home", lambda d: []),
            mock.patch.object(nfc_card.chat, "home", lambda d: None),
            no_wait(),
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaises(AdbError) as caught,
        ):
            nfc_card.CardRun(ctx).received()
        self.assertEqual(d.round_trips(), 1)
        self.assertIn("null root node", str(caught.exception))
        self.assertIsNone(d.recoveries_left)

    def test_wait_card_allows_one_round_trip_over_its_polls(self):
        d = ScriptedPhone([NULL_ROOT])
        ctx = Context("nfc_card", d, {"_path": ""})
        polls = []

        def poll():
            polls.append(1)
            try:
                d.dump()
            except AdbError:
                return None if len(polls) < 4 else True
            return None

        with no_wait(), contextlib.redirect_stdout(io.StringIO()):
            self.assertTrue(nfc_card.wait_card(ctx, "b", "x", poll))
        self.assertEqual(len(polls), 4)
        self.assertEqual(d.round_trips(), 1)
        self.assertEqual(d.reported, [RECOVERY_LINE.strip()])
        self.assertEqual(d.report, d.reported.append)


if __name__ == "__main__":
    unittest.main()
