"""Offline tests of the output's language and of what a person must notice in it: no phone, no adb.

UIA_LANG and tr(); no message of the sources left as a « français /
English » pair; the box a request is printed in and the countdown under
it, on a terminal and in a log, driven by invented clock readings; the
statuses of a check and of the summary; the message of a failed
``uiautomator dump``.
"""

from __future__ import annotations

import ast
import contextlib
import io
import os
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import run  # noqa: E402
from scenarios import nfc_card  # noqa: E402
from uia import console, lang  # noqa: E402
from uia.config import KNOWN_KEYS, load_config  # noqa: E402
from uia.device import Device, explain_dump_failure  # noqa: E402
from uia.errors import AdbError, ScenarioSkipped, UiError  # noqa: E402
from uia.profile import Profile  # noqa: E402
from uia.runner import FAIL, PASS, SKIP, Context, status_label  # noqa: E402

NULL_ROOT_ANSWER = "ERROR: null root node returned by UiTestAutomationBridge."


class LangCase(unittest.TestCase):
    """Starts every test with no language set and UIA_LANG out of the environment."""

    def setUp(self):
        lang.reset()
        self.addCleanup(lang.reset)
        env = mock.patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("UIA_LANG", None)


class TrTest(LangCase):
    def test_french_by_default(self):
        self.assertEqual(lang.current(), "fr")
        self.assertEqual(lang.tr("bonjour", "hello"), "bonjour")

    def test_environment_picks_english(self):
        os.environ["UIA_LANG"] = "en"
        self.assertEqual(lang.tr("bonjour", "hello"), "hello")

    def test_set_lang_wins_over_the_environment(self):
        os.environ["UIA_LANG"] = "en"
        lang.set_lang("fr")
        self.assertEqual(lang.tr("bonjour", "hello"), "bonjour")
        lang.reset()
        self.assertEqual(lang.tr("bonjour", "hello"), "hello")

    def test_values(self):
        for value, expected in (
            ("en", "en"),
            ("EN", "en"),
            (" en_CA ", "en"),
            ("en-US", "en"),
            ("fr_CA", "fr"),
            ("de", "fr"),
            ("", "fr"),
            (None, "fr"),
        ):
            self.assertEqual(lang.normalize(value), expected, value)

    def test_known_key_read_like_the_others(self):
        self.assertIn("UIA_LANG", KNOWN_KEYS)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "uia.env"
            path.write_text("UIA_LANG=en\n", encoding="utf-8")
            self.assertEqual(load_config(path, {}).get("UIA_LANG"), "en")
            self.assertEqual(load_config(path, {"UIA_LANG": "fr"}).get("UIA_LANG"), "fr")

    def test_run_list_speaks_the_language_of_uia_lang(self):
        env = {**os.environ, "UIA_CONFIG": "/nonexistent/uia.env"}
        outputs = {}
        for value in ("", "en"):
            env["UIA_LANG"] = value
            proc = subprocess.run(
                [sys.executable, str(ROOT / "run.py"), "--list"], capture_output=True, text=True, timeout=60, env=env
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            outputs[value] = proc.stdout
        self.assertIn("Carte NFC, semi-automatique [semi-automatique, à nommer]", outputs[""])
        self.assertIn("NFC card, semi-automatic [semi-automatic, run by name]", outputs["en"])
        self.assertNotIn("semi-automatique", outputs["en"])


class NoPairLeftTest(unittest.TestCase):
    """No string the runner or a scenario prints is a « français / English » pair any more.

    Every string literal of run.py, uia/ and scenarios/ is read through
    the AST, docstrings aside; an f-string is read with « {} » for each
    of its fields. A literal holding « / », or opening on « / » as the
    second half of an implicit concatenation used to, is a pair left.
    """

    #: (file, literal) that hold « / » without being a pair.
    ALLOWED = {
        ("uia/nfc.py", r"\d+( / \d+)? octets"),
        ("uia/note_share.py", "Imprimer / PDF"),
        ("scenarios/hardware.py", "Capteur de profondeur (ToF / lidar)"),
        ("scenarios/hardware.py", r"^\d+ / \d+$"),
    }

    def literals(self, path: Path):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        docstrings, parts = set(), set()
        for node in ast.walk(tree):
            if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)) and node.body:
                first = node.body[0]
                if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant):
                    docstrings.add(id(first.value))
            if isinstance(node, ast.JoinedStr):
                parts.update(id(v) for v in node.values)
        for node in ast.walk(tree):
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                if id(node) not in docstrings and id(node) not in parts:
                    yield node.lineno, node.value
            elif isinstance(node, ast.JoinedStr):
                yield node.lineno, "".join(v.value if isinstance(v, ast.Constant) else "{}" for v in node.values)

    def test_sources_hold_no_bilingual_pair(self):
        files = [ROOT / "run.py", *sorted((ROOT / "uia").glob("*.py")), *sorted((ROOT / "scenarios").glob("*.py"))]
        self.assertGreater(len(files), 20)
        found = []
        for path in files:
            name = path.relative_to(ROOT).as_posix()
            for line, text in self.literals(path):
                if (" / " in text or text.lstrip().startswith("/ ")) and (name, text) not in self.ALLOWED:
                    found.append(f"{name}:{line}: {text[:80]!r}")
        self.assertEqual(found, [])

    def test_the_scan_sees_a_pair(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "pair.py"
            path.write_text(
                '"""Doc / string."""\nX = f"introuvable / not found: {1}"\nY = ("a " "/ b")\n', encoding="utf-8"
            )
            texts = [t for _, t in self.literals(path)]
        self.assertIn("introuvable / not found: {}", texts)
        self.assertIn("a / b", texts)
        self.assertNotIn("Doc / string.", texts)


class BoxTest(LangCase):
    def test_lines(self):
        lines = console.box("Tenez la carte au dos du téléphone", "Attente : 60 s.")
        self.assertEqual(len(lines), 4)
        self.assertEqual(lines[0], "╔" + "═" * console.RULE)
        self.assertEqual(lines[1], "║ 🪪 👉 TENEZ LA CARTE AU DOS DU TÉLÉPHONE")
        self.assertEqual(lines[2], "║ Attente : 60 s.")
        self.assertEqual(lines[3], "╚" + "═" * console.RULE)

    def test_no_detail_no_detail_line(self):
        self.assertEqual(len(console.box("Rangez la carte")), 3)

    def test_printed_between_blank_lines(self):
        out = io.StringIO()
        console.print_box(console.box("a", "b", icon=console.TOUCH), out)
        self.assertEqual(
            out.getvalue().split("\n"), ["", "    ╔" + "═" * 64, "    ║ 👆 A", "    ║ b", "    ╚" + "═" * 64, "", ""]
        )

    def test_context_ask_masks_the_secrets(self):
        ctx = Context("x", Device(serial="FAKE"), {"_path": "", "UIA_SELF_PASSWORD": "uia-invented-secret"})
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            ctx.ask("tapez uia-invented-secret", "détail uia-invented-secret")
        self.assertNotIn("uia-invented-secret", out.getvalue())
        self.assertIn("║ 🪪 👉 TAPEZ ***", out.getvalue())


class CountdownTest(LangCase):
    @staticmethod
    def text(seconds: int) -> str:
        return f"⏳ en attente de la carte… {seconds} s"

    def test_tty_rewrites_one_line_in_place(self):
        out = io.StringIO()
        countdown = console.Countdown(60, self.text, out=out, tty=True, start=100.0)
        for now in (100.0, 100.4, 101.2, 101.5, 159.9):
            countdown.tick(now)
        countdown.finish("✅ carte détectée (60 s)")
        written = out.getvalue()
        self.assertEqual(written.count("\n"), 1)
        frames = [f.strip() for f in written.split("\r") if f.strip()]
        self.assertEqual(
            frames,
            [
                "⏳ en attente de la carte… 60 s",
                "⏳ en attente de la carte… 59 s",
                "⏳ en attente de la carte… 1 s",
                "✅ carte détectée (60 s)",
            ],
        )
        self.assertTrue(written.endswith("\r    ✅ carte détectée (60 s)\n"))

    def test_log_gets_one_line_every_ten_seconds(self):
        out = io.StringIO()
        countdown = console.Countdown(60, self.text, out=out, tty=False, start=0.0)
        for now in range(0, 62):
            countdown.tick(float(now))
        countdown.finish("❌ rien en 60 s (carte non touchée ?)")
        lines = out.getvalue().splitlines()
        self.assertNotIn("\r", out.getvalue())
        self.assertEqual(
            [line.strip() for line in lines],
            [f"⏳ en attente de la carte… {n} s" for n in (60, 50, 40, 30, 20, 10, 0)]
            + ["❌ rien en 60 s (carte non touchée ?)"],
        )

    def test_never_below_zero(self):
        countdown = console.Countdown(5, self.text, out=io.StringIO(), tty=False, start=0.0)
        self.assertEqual(countdown.remaining(9.0), 0)
        self.assertEqual(countdown.remaining(0.5), 5)

    def test_a_stream_without_a_terminal_is_not_a_tty(self):
        self.assertFalse(console.is_tty(io.StringIO()))
        self.assertFalse(console.Countdown(1, self.text, out=io.StringIO()).tty)

    def test_wait_card_counts_down_then_says_what_came(self):
        clock = iter(float(n) for n in range(0, 100))
        answers = iter([None] * 12 + [("written", "ok")])
        ctx = Context("nfc_card", Device(serial="FAKE"), {"_path": ""})
        out = io.StringIO()
        with (
            mock.patch.object(nfc_card.time, "sleep", lambda s: None),
            mock.patch.object(nfc_card.time, "monotonic", lambda: next(clock)),
            contextlib.redirect_stdout(out),
        ):
            self.assertEqual(nfc_card.wait_card(ctx, "a", "x", lambda: next(answers)), ("written", "ok"))
        lines = [line.strip() for line in out.getvalue().splitlines()]
        self.assertEqual(
            lines,
            ["⏳ en attente de la carte… 59 s", "⏳ en attente de la carte… 50 s", "✅ carte détectée (12 s)"],
        )

    def test_close_ends_the_in_place_line_once(self):
        out = io.StringIO()
        countdown = console.Countdown(60, self.text, out=out, tty=True, start=0.0)
        countdown.tick(3.0)
        countdown.close()
        countdown.close()
        self.assertEqual(out.getvalue(), "\r    ⏳ en attente de la carte… 57 s\n")

    def test_close_writes_nothing_in_a_log(self):
        out = io.StringIO()
        countdown = console.Countdown(60, self.text, out=out, tty=False, start=0.0)
        countdown.tick(3.0)
        countdown.close()
        self.assertEqual(out.getvalue(), "    ⏳ en attente de la carte… 57 s\n")

    def test_wait_card_ends_the_line_when_poll_fails(self):
        clock = iter(float(n) for n in range(0, 100))
        answers = iter([None, None])

        def poll():
            answer = next(answers, "fail")
            if answer == "fail":
                raise AdbError(explain_dump_failure(NULL_ROOT_ANSWER))
            return answer

        ctx = Context("nfc_card", Device(serial="FAKE"), {"_path": ""})
        out = io.StringIO()
        out.isatty = lambda: True
        with (
            mock.patch.object(nfc_card.time, "sleep", lambda s: None),
            mock.patch.object(nfc_card.time, "monotonic", lambda: next(clock)),
            contextlib.redirect_stdout(out),
            self.assertRaises(AdbError),
        ):
            nfc_card.wait_card(ctx, "a", "x", poll)
        self.assertTrue(out.getvalue().endswith("⏳ en attente de la carte… 58 s\n"))

    def test_wait_card_in_english(self):
        lang.set_lang("en")
        self.assertEqual(nfc_card.countdown_text(7), "⏳ waiting for the card… 7 s")


class StatusTest(LangCase):
    def test_labels(self):
        self.assertEqual(status_label(PASS), "✅ [OK]")
        self.assertEqual(status_label(FAIL), "❌ [ÉCHEC]")
        self.assertEqual(status_label(SKIP), "⏭ [IGNORÉ]")
        lang.set_lang("en")
        self.assertEqual(status_label(FAIL), "❌ [FAIL]")
        self.assertEqual(status_label(SKIP), "⏭ [SKIP]")

    def test_codes_never_depend_on_the_language(self):
        self.assertEqual((PASS, FAIL, SKIP), ("OK", "FAIL", "SKIP"))

    def test_check_line(self):
        device = mock.Mock(spec=Device)
        device.redactor = mock.Mock()
        device.redact = lambda text: text
        device.screen_state.return_value = (True, False)
        device.save_failure.return_value = []
        device.profile = Profile()
        ctx = Context("x", device, {"_path": ""})
        out = io.StringIO()

        def skip():
            raise ScenarioSkipped("pas configuré")

        def fail():
            raise UiError("introuvable")

        with contextlib.redirect_stdout(out):
            ctx.check("a", lambda: None)
            ctx.check("b", skip)
            ctx.check("c", fail)
        lines = [line.strip() for line in out.getvalue().splitlines()]
        self.assertIn("✅ [OK] a", lines)
        self.assertIn("⏭ [IGNORÉ] b — pas configuré", lines)
        self.assertIn("❌ [ÉCHEC] c — introuvable", lines)


class ManualLineTest(LangCase):
    def lines(self) -> str:
        ctx = Context("x", Device(serial="FAKE"), {"_path": ""})
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            ctx.manual("supprimer la note")
        return out.getvalue()

    def test_prefix_follows_the_language(self):
        self.assertEqual(self.lines(), "    À LA MAIN : supprimer la note\n")
        lang.set_lang("en")
        self.assertEqual(self.lines(), "    MANUAL: supprimer la note\n")


class FakePhone:
    """What run.main asks of a Device before and after the scenarios."""

    def __init__(self, serial=None):
        self.serial = serial
        self.verbose = False
        self.out_dir = Path("/nonexistent/out")
        self.redactor = mock.Mock()
        self.profile = Profile()

    def ensure_connected(self):
        return "FAKE"

    def app_version(self):
        return "1.0", "1"

    def wake_and_unlock(self):
        return True

    def redact(self, text):
        return text

    def screen_state(self):
        return True, False

    def save_failure(self, name):
        return []

    def close(self):
        pass


def fake_scenario() -> types.ModuleType:
    module = types.ModuleType("fake")
    module.NAME = "fake"
    module.TITLE = ("Scénario inventé", "Invented scenario")

    def fail():
        raise UiError("introuvable")

    def run_checks(ctx):
        ctx.check("a", lambda: None)
        ctx.check("b", fail)

    module.run = run_checks
    return module


class RunOutputTest(LangCase):
    def run_main(self, value: str) -> str:
        out = io.StringIO()
        with (
            mock.patch.dict(
                os.environ, {"UIA_LANG": value, "UIA_CONFIG": "/nonexistent/uia.env", "UIA_FAST_DUMP": "0"}
            ),
            mock.patch.object(run, "Device", FakePhone),
            mock.patch.object(run, "start_from_home", lambda device: None),
            mock.patch.dict(run.SCENARIOS, {"fake": fake_scenario()}),
            contextlib.redirect_stdout(out),
        ):
            self.assertEqual(run.main(["fake"]), 1)
        return out.getvalue()

    def test_summary_in_french(self):
        text = self.run_main("fr")
        self.assertIn("== fake — Scénario inventé", text)
        self.assertRegex(text, r"\n== Résumé \(\d+s\)\n")
        self.assertIn("  ✅ [OK] fake › a\n", text)
        self.assertIn("  ❌ [ÉCHEC] fake › b\n", text)
        self.assertIn("  1 OK, 1 échec(s), 0 ignoré(s)\n", text)
        self.assertIn("Téléphone : FAKE", text)
        self.assertNotIn(" / ", text)

    def test_summary_in_english(self):
        text = self.run_main("en")
        self.assertIn("== fake — Invented scenario", text)
        self.assertRegex(text, r"\n== Summary \(\d+s\)\n")
        self.assertIn("  ❌ [FAIL] fake › b\n", text)
        self.assertIn("  1 OK, 1 failed, 0 skipped\n", text)
        self.assertIn("Phone: FAKE", text)
        self.assertNotIn("échec", text)


class DumpPhone(Device):
    """A Device whose adb answers every ``uiautomator dump`` with answer, and records the calls."""

    def __init__(self, answer: bytes):
        super().__init__(serial="FAKE")
        self.answer = answer
        self.calls: list[tuple[str, ...]] = []

    def adb(self, *args, timeout=30, check=True):
        self.calls.append(args)
        return self.answer


class DumpErrorTest(LangCase):
    def test_null_root_explained_in_french_then_quoted(self):
        message = explain_dump_failure(NULL_ROOT_ANSWER + "\n")
        self.assertTrue(message.startswith("uiautomator dump : Android n'a renvoyé aucune fenêtre lisible"))
        self.assertIn("l'écran est peut-être verrouillé, en veille", message)
        self.assertIn("essayez de déverrouiller et de revenir à l'accueil", message)
        self.assertTrue(message.endswith(f"Android : « {NULL_ROOT_ANSWER} »"))

    def test_null_root_in_english(self):
        lang.set_lang("en")
        message = explain_dump_failure(NULL_ROOT_ANSWER)
        self.assertIn("Android returned no readable window (null root node)", message)
        self.assertTrue(message.endswith(f"Android: « {NULL_ROOT_ANSWER} »"))

    def test_empty_and_other_answers(self):
        self.assertIn("(réponse vide)", explain_dump_failure("  "))
        self.assertIn("ne se stabilise pas", explain_dump_failure("ERROR: could not get idle state."))
        self.assertIn("« Killed »", explain_dump_failure("Killed"))

    def test_dump_asks_the_phone_for_stderr_and_reports_it(self):
        d = DumpPhone(NULL_ROOT_ANSWER.encode() + b"\n")
        d.recover_unreadable = False
        with mock.patch("uia.device.time.sleep", lambda s: None), self.assertRaises(AdbError) as caught:
            d.dump()
        self.assertEqual(len(d.calls), 3)
        self.assertEqual(d.calls[0], ("shell", "uiautomator", "dump", "/sdcard/uia_dump.xml", "2>&1"))
        self.assertIn("Android n'a renvoyé aucune fenêtre lisible", str(caught.exception))
        self.assertIn(NULL_ROOT_ANSWER, str(caught.exception))

    def test_dump_still_reads_a_good_answer(self):
        d = DumpPhone(b"UI hierchary dumped to: /sdcard/uia_dump.xml\n")
        xml = "<?xml version='1.0' ?><hierarchy rotation=\"0\"></hierarchy>"
        d.adb = lambda *args, timeout=30, check=True: (
            xml.encode() if args[0] == "exec-out" else b"UI hierchary dumped to: /sdcard/uia_dump.xml\n"
        )
        self.assertEqual(d.dump(), [])
        self.assertEqual(d.last_xml, xml)


if __name__ == "__main__":
    unittest.main()
