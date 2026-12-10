"""Offline tests of the per-check profile: what each adb command is filed as, the line the runner prints.

No phone, no adb: subprocess.run is replaced where Device.adb is driven,
and the profile's clock is a counter the test moves.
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
from test_chooser import FakeStdin  # noqa: E402
from test_go_home import no_wait  # noqa: E402

from scenarios import nfc_card  # noqa: E402
from uia import domdump, lang  # noqa: E402
from uia.device import DUMP_ON_PHONE, Device  # noqa: E402
from uia.errors import AdbError, UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402
from uia.profile import KINDS, Profile, Summary, classify, summary_line  # noqa: E402
from uia.runner import Context  # noqa: E402


class Clock:
    """A clock that reads now, moved by the test."""

    def __init__(self):
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


def summary(total: float, person: float = 0.0, **filed: tuple[int, float]) -> Summary:
    counts = dict.fromkeys(KINDS, 0)
    seconds = dict.fromkeys(KINDS, 0.0)
    for kind, (count, secs) in filed.items():
        counts[kind], seconds[kind] = count, secs
    return Summary(total, counts, seconds, person)


class ClassifyTest(unittest.TestCase):
    def test_kinds(self):
        cases = {
            ("shell", "uiautomator", "dump", DUMP_ON_PHONE, "2>&1"): ("uiautomator", 1),
            ("exec-out", "cat", DUMP_ON_PHONE): ("uiautomator", 0),
            ("shell", "input", "tap", "10", "20"): ("tap", 1),
            ("shell", "input", "swipe", "1", "2", "3", "4", "400"): ("swipe", 1),
            ("shell", "input", "text", "abc"): ("text", 1),
            ("shell", "input", "keyevent", "4"): ("key", 1),
            ("shell", "input", "keycombination", "113", "123"): ("key", 1),
            ("shell", "am", "start", "-n", "x/.Main"): ("launch", 1),
            ("shell", "monkey", "-p", "x", "1"): ("launch", 1),
            ("shell", "am", "force-stop", "x"): ("other", 1),
            ("shell", "dumpsys", "input_method"): ("other", 1),
            ("exec-out", "screencap", "-p"): ("other", 1),
            ("forward", "tcp:0", "localabstract:x"): ("other", 1),
        }
        for args, expected in cases.items():
            with self.subTest(args=args):
                self.assertEqual(classify(args), expected)


class ProfileTest(unittest.TestCase):
    def test_commands_are_filed_by_kind(self):
        clock = Clock()
        p = Profile(clock)
        p.record(("shell", "input", "tap", "1", "2"), 0.75)
        p.record(("shell", "input", "tap", "3", "4"), 0.25)
        p.record(("shell", "uiautomator", "dump", DUMP_ON_PHONE), 1.5)
        p.record(("exec-out", "cat", DUMP_ON_PHONE), 0.25)
        clock.now = 5.0
        s = p.summary()
        self.assertEqual((s.counts["tap"], s.seconds["tap"]), (2, 1.0))
        self.assertEqual((s.counts["uiautomator"], s.seconds["uiautomator"]), (1, 1.75))
        self.assertEqual((s.total, s.phone, s.waits, s.person), (5.0, 2.75, 2.25, 0.0))

    def test_the_person_s_time_files_no_command(self):
        clock = Clock()
        p = Profile(clock)
        p.record(("shell", "input", "keyevent", "3"), 0.5)
        with p.person():
            clock.now = 10.0
            p.record(("shell", "uiautomator", "dump", DUMP_ON_PHONE), 2.0)
            with p.person():  # nested: counted once
                clock.now = 20.0
        clock.now = 21.0
        s = p.summary()
        self.assertEqual(s.counts["uiautomator"], 0)
        self.assertEqual((s.person, s.phone, s.waits), (20.0, 0.5, 0.5))

    def test_reset_starts_over(self):
        clock = Clock()
        p = Profile(clock)
        p.record(("shell", "input", "tap", "1", "2"), 0.75)
        clock.now = 3.0
        p.reset()
        clock.now = 4.0
        s = p.summary()
        self.assertEqual((s.total, sum(s.counts.values()), s.person), (1.0, 0, 0.0))

    def test_a_reset_inside_the_person_s_block_keeps_it_open(self):
        clock = Clock()
        p = Profile(clock)
        with p.person():
            clock.now = 10.0
            p.reset()
            clock.now = 12.0
            p.record(("shell", "input", "tap", "1", "2"), 0.5)  # still the person's
        p.record(("shell", "input", "tap", "1", "2"), 0.5)
        s = p.summary()
        self.assertEqual((s.counts["tap"], s.person), (1, 2.0))  # only the person's time after the reset


class SummaryLineTest(unittest.TestCase):
    def setUp(self):
        self.addCleanup(lang.reset)

    def test_french(self):
        lang.set_lang("fr")
        s = summary(
            31.35,
            dom=(12, 0.4),
            uiautomator=(2, 4.1),
            tap=(14, 10.5),
            text=(1, 0.75),
            launch=(1, 0.6),
        )
        self.assertEqual(
            summary_line(s),
            "⏱ 31 s : 12 lectures DOM (0,4 s), 2 lectures uiautomator (4,1 s), 14 appuis (10,5 s), "
            "1 saisie (0,8 s), 1 lancement (0,6 s), attentes 15,0 s",
        )

    def test_english_with_the_person(self):
        lang.set_lang("en")
        s = summary(70.0, person=45.0, uiautomator=(1, 2.0), key=(2, 1.5), other=(3, 0.5))
        self.assertEqual(
            summary_line(s),
            "⏱ 70 s: 1 uiautomator read (2.0 s), 2 keys (1.5 s), 3 other adb commands (0.5 s), "
            "waits 21.0 s, waiting for the person 45.0 s",
        )

    def test_a_kind_with_time_and_no_command_shows_its_time(self):
        lang.set_lang("fr")
        s = summary(3.0, dom=(0, 0.3), uiautomator=(1, 1.5))
        self.assertEqual(
            summary_line(s), "⏱ 3 s : 0 lecture DOM (0,3 s), 1 lecture uiautomator (1,5 s), attentes 1,2 s"
        )
        lang.set_lang("en")
        self.assertTrue(summary_line(s).startswith("⏱ 3 s: 0 DOM reads (0.3 s), 1 uiautomator read"))

    def test_no_command_no_line(self):
        self.assertIsNone(summary_line(summary(12.0, person=12.0)))


class DeviceTimingTest(unittest.TestCase):
    """Device.adb files each command it runs; a DOM read is filed apart, without the adb of its connection."""

    def test_adb_files_its_command_even_when_it_fails(self):
        clock = Clock()
        d = Device(serial="FAKE")
        d.profile = Profile(clock)
        answers = iter([subprocess.CompletedProcess([], 0, b"", b""), subprocess.CompletedProcess([], 1, b"", b"no")])

        def run(cmd, **kw):
            clock.now += 0.75
            return next(answers)

        with mock.patch.object(subprocess, "run", run):
            d.tap((10, 20))
            with self.assertRaises(AdbError):
                d.shell("am", "start", "-n", "x/.Main")
        s = d.profile.summary()
        self.assertEqual((s.counts["tap"], s.seconds["tap"]), (1, 0.75))
        self.assertEqual((s.counts["launch"], s.seconds["launch"]), (1, 0.75))

    def test_a_dom_read_is_one_dom_read_without_its_connection(self):
        xml = dump(node("lu"))
        d = Timed()

        class Reader:
            def may_answer(self):
                return True

            def read(self):
                d.adb("forward", "tcp:0", "localabstract:x")  # the connection: 0.5 s, filed as other
                d.clock.now += 0.25  # the evaluate
                return xml, parse_dump(xml)

        d.fast_dump = True
        d._dom = Reader()
        nodes = d.dump()
        self.assertEqual([n.text for n in nodes], ["lu"])
        s = d.profile.summary()
        self.assertEqual((s.counts["dom"], s.seconds["dom"]), (1, 0.25))
        self.assertEqual((s.counts["other"], s.seconds["other"]), (1, 0.5))
        self.assertEqual(s.counts["uiautomator"], 0)

    def test_a_dom_read_given_up_files_its_time_and_no_dom_read(self):
        for name, answer in (("refused", None), ("failed", RuntimeError("invented")), ("origin", domdump.NEED_ORIGIN)):
            with self.subTest(name):
                d = GivenUp(answer)
                self.assertEqual([n.text for n in d.dump()], ["lu"])
                s = d.profile.summary()
                self.assertEqual((s.counts["dom"], s.seconds["dom"]), (0, 0.25))
                self.assertEqual((s.counts["uiautomator"], s.seconds["uiautomator"]), (1, 0.5))


class Timed(RecordingDevice):
    """A RecordingDevice on a test clock: each adb command takes 0.5 s of it, filed as Device.adb files it."""

    def __init__(self):
        super().__init__()
        self.clock = Clock()
        self.profile = Profile(self.clock)

    def adb(self, *args, timeout=30, check=True):
        started = self.clock.now
        self.clock.now += 0.5
        self.profile.record(args, self.clock.now - started)
        return super().adb(*args, timeout=timeout, check=check)


class GivenUp(Timed):
    """A Timed phone whose DOM read takes 0.25 s and gives answer (raised when an exception); uiautomator reads « lu »."""

    def __init__(self, answer):
        super().__init__()
        self.fast_dump = True
        self._dom = self
        self.answer = answer

    def may_answer(self):
        return True

    def read(self):
        self.clock.now += 0.25
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer

    def uiautomator_dump(self, retries=3):
        self.adb("shell", "uiautomator", "dump")  # 0.5 s, filed as one uiautomator read
        return parse_dump(dump(node("lu")))


class RunnerLineTest(unittest.TestCase):
    """The runner prints the profile line of each check after its status line and its captures."""

    def setUp(self):
        lang.set_lang("fr")
        self.addCleanup(lang.reset)

    def run_checks(self, *checks) -> str:
        d = Timed()
        d.save_failure = lambda name: (d.shell("input", "tap", "9", "9"), [Path("/nonexistent/capture.png")])[1]
        ctx = Context("x", d, {"_path": ""})
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            for name, fn in checks:
                ctx.check(name, fn(d))
        return out.getvalue()

    def test_line_after_the_status_and_the_captures(self):
        def two_taps(d):
            return lambda: (d.tap((1, 1)), d.tap((2, 2)))

        def fails(d):
            def run():
                d.keyevent(4)
                raise UiError("introuvable")

            return run

        out = self.run_checks(("a", two_taps), ("b", fails)).splitlines()
        self.assertEqual(
            out,
            [
                "  ▸ a",
                "    ✅ [OK] a",
                "    ⏱ 1 s : 2 appuis (1,0 s), attentes 0,0 s",
                "  ▸ b",
                "    ❌ [ÉCHEC] b — introuvable",
                "      capture: /nonexistent/capture.png",
                "    ⏱ 0 s : 1 touche (0,5 s), attentes 0,0 s",  # the capture's tap is not the check's
            ],
        )

    def test_a_check_that_sends_nothing_prints_no_line(self):
        out = self.run_checks(("a", lambda d: lambda: None))
        self.assertEqual(out, "  ▸ a\n    ✅ [OK] a\n")

    def test_enter_and_the_card_wait_are_the_person_s(self):
        d = Timed()
        ctx = Context("x", d, {"_path": ""})
        stdin = FakeStdin("\n")
        read = stdin.readline

        def slow_readline(*args):
            d.clock.now += 5.0
            return read(*args)

        stdin.readline = slow_readline
        ctx.stdin = stdin
        polls = iter([None, True])

        def step():
            d.keyevent(3)
            ctx.wait_enter()
            nfc_card.wait_card(ctx, "b", "x", lambda: (d.dump(), next(polls))[1])

        d.dump = lambda retries=3: (d.shell("uiautomator", "dump", DUMP_ON_PHONE), [])[1]
        out = io.StringIO()
        with no_wait(), contextlib.redirect_stdout(out):
            ctx.check("b", step)
        # The key 0.5 s; the person: Enter 5 s, then two polls, their reads (0.5 s each) included
        self.assertEqual(
            out.getvalue().splitlines()[-1],
            "    ⏱ 6 s : 1 touche (0,5 s), attentes 0,0 s, attente de la personne 6,0 s",
        )


if __name__ == "__main__":
    unittest.main()
