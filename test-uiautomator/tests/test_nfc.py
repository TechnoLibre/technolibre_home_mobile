"""Offline tests of the NFC scenarios (nfc_ui, nfc_card) and their helpers: no phone, no adb.

The dumps are invented screens shaped like the app's; the card text and
the template names are invented as well.
"""

from __future__ import annotations

import contextlib
import io
import itertools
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

import run  # noqa: E402
from scenarios import DEFAULT, SCENARIOS, nfc_card, nfc_ui  # noqa: E402
from uia import app, console, lang, nfc  # noqa: E402
from uia.config import KNOWN_KEYS, load_config  # noqa: E402
from uia.errors import UiError, UiTimeout  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402
from uia.runner import FAIL, PASS, SKIP, Context  # noqa: E402

BUTTON = "android.widget.Button"
TEXT_VIEW = "android.widget.TextView"


def tree(*children: str) -> str:
    """A dump whose argument strings are already nested ``<node>`` elements."""
    return "<?xml version='1.0' ?><hierarchy rotation=\"0\">" + "".join(children) + "</hierarchy>"


def parent(*children: str, cls="android.view.View", text="", bounds="[0,0][1000,200]") -> str:
    return (
        f'<node text="{text}" resource-id="" class="{cls}" package="ca.erplibre.home" '
        f'content-desc="" bounds="{bounds}">' + "".join(children) + "</node>"
    )


@contextlib.contextmanager
def fast_clock(step: float = 1.0):
    """Sleeps return at once; the clock of nfc_card advances step seconds per read."""
    clock = itertools.count(0, step)
    with (
        mock.patch.object(nfc_card.time, "sleep", lambda s: None),
        mock.patch.object(nfc_card.time, "monotonic", lambda: float(next(clock))),
    ):
        yield


class RegistrationTest(unittest.TestCase):
    def test_registered_and_semi_automatic_left_out_of_the_default(self):
        self.assertIs(SCENARIOS["nfc_ui"], nfc_ui)
        self.assertIs(SCENARIOS["nfc_card"], nfc_card)
        self.assertTrue(nfc_card.SEMI_AUTOMATIC)
        self.assertFalse(getattr(nfc_ui, "SEMI_AUTOMATIC", False))
        self.assertIn("nfc_ui", DEFAULT)
        self.assertNotIn("nfc_card", DEFAULT)
        self.assertEqual(DEFAULT, [n for n in SCENARIOS if n not in ("nfc_card", "nfc_read_actions")])

    def test_key_known(self):
        self.assertIn("UIA_NFC_CARD", KNOWN_KEYS)
        self.assertEqual(nfc_card.KEY, "UIA_NFC_CARD")

    def test_list_marks_the_semi_automatic(self):
        out = subprocess.run(
            [sys.executable, str(ROOT / "run.py"), "--list"], capture_output=True, text=True, timeout=60
        )
        self.assertEqual(out.returncode, 0, out.stderr)
        lines = {line.split()[0]: line for line in out.stdout.splitlines() if line[:1].strip()}
        self.assertIn("nfc_ui", lines)
        self.assertIn("semi-automatique", lines["nfc_card"])
        self.assertNotIn("semi-automatique", lines["nfc_ui"])


class Phone(RecordingDevice):
    """A RecordingDevice that run.main accepts as a connected, unlocked phone."""

    def ensure_connected(self):
        return "FAKE"

    def app_version(self):
        return "0.0", "1"

    def wake_and_unlock(self, wait=2.0):
        return True


class RunSelectionTest(unittest.TestCase):
    """run.main runs nfc_card only when it is named."""

    def ran(self, argv: list[str]) -> list[str]:
        ran: list[str] = []
        patches = [
            mock.patch.object(module, "run", lambda ctx, n=name: ran.append(n)) for name, module in SCENARIOS.items()
        ]
        with contextlib.ExitStack() as stack:
            for p in patches:
                stack.enter_context(p)
            stack.enter_context(mock.patch.object(run, "Device", lambda serial=None: Phone()))
            stack.enter_context(mock.patch.object(run, "load_config", lambda: {"_path": "", "UIA_FAST_DUMP": "0"}))
            stack.enter_context(mock.patch.object(run, "start_from_home", lambda d: None))
            stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
            run.main(argv)
        return ran

    def test_default_run_leaves_nfc_card_out(self):
        self.assertEqual(self.ran([]), DEFAULT)

    def test_named_runs(self):
        self.assertEqual(self.ran(["nfc_card"]), ["nfc_card"])


class GateTest(unittest.TestCase):
    def run_card(self, config: dict[str, str], failing: str = "") -> tuple[list[str], dict[str, str], Phone, str]:
        called: list[str] = []

        def make(name):
            def step(self):
                called.append(name)
                if name == failing:
                    raise UiError("invented failure")

            return step

        d = Phone()
        out = io.StringIO()
        with (
            mock.patch.object(nfc_card.CardRun, "prepare", make("prepare")),
            mock.patch.object(nfc_card.CardRun, "write", make("write")),
            mock.patch.object(nfc_card.CardRun, "received", make("received")),
            mock.patch.object(nfc_card.CardRun, "note", make("note")),
            contextlib.redirect_stdout(out),
        ):
            ctx = Context("nfc_card", d, {"_path": "", **config})
            nfc_card.run(ctx)
        return called, {r.name: r.status for r in ctx.results}, d, out.getvalue()

    def test_off_values_skip_every_check_without_touching_the_phone(self):
        for config in (
            {},
            {"UIA_NFC_CARD": ""},
            {"UIA_NFC_CARD": "0"},
            {"UIA_NFC_CARD": "non"},
            {"UIA_NFC_CARD": "no"},
        ):
            called, status, d, out = self.run_card(config)
            self.assertEqual(called, [], config)
            self.assertEqual(status, dict.fromkeys(nfc_card.CHECKS, SKIP), config)
            self.assertEqual(d.calls, [], config)
            self.assertIn("UIA_NFC_CARD", out)
            self.assertNotIn(console.CARD, out)

    def test_on_values_run_the_steps_in_order(self):
        for value in ("1", "oui", "TRUE", " yes "):
            called, status, _, _ = self.run_card({"UIA_NFC_CARD": value})
            self.assertEqual(called, ["prepare", "write", "received", "note"], value)
            self.assertEqual(status, dict.fromkeys(nfc_card.CHECKS, PASS), value)

    def test_the_preparation_comes_first(self):
        self.assertEqual(nfc_card.CHECKS[0], "preparer_carte")

    def test_a_failed_step_skips_the_next(self):
        called, status, _, _ = self.run_card({"UIA_NFC_CARD": "1"}, failing="prepare")
        self.assertEqual(called, ["prepare"])
        self.assertEqual(
            status,
            {"preparer_carte": FAIL, "ecrire_carte": SKIP, "carte_recue": SKIP, "note_de_la_carte": SKIP},
        )
        called, status, _, _ = self.run_card({"UIA_NFC_CARD": "1"}, failing="write")
        self.assertEqual(called, ["prepare", "write"])
        self.assertEqual(
            status,
            {"preparer_carte": PASS, "ecrire_carte": FAIL, "carte_recue": SKIP, "note_de_la_carte": SKIP},
        )
        called, status, _, _ = self.run_card({"UIA_NFC_CARD": "1"}, failing="received")
        self.assertEqual(called, ["prepare", "write", "received"])
        self.assertEqual(status["note_de_la_carte"], SKIP)

    def test_environment_turns_it_on_for_one_run(self):
        missing = Path("/nonexistent/uiautomator.env")
        self.assertTrue(nfc_card.enabled(load_config(missing, {"UIA_NFC_CARD": "1"})))
        self.assertFalse(nfc_card.enabled(load_config(missing, {})))


class PromptTest(unittest.TestCase):
    def setUp(self):
        self.addCleanup(lang.reset)
        lang.set_lang("fr")

    def test_wording(self):
        instruction, detail = nfc_card.PROMPT_WRITE
        self.assertEqual(instruction[0], "Posez la carte au dos du téléphone")
        self.assertIn("« Carte écrite et vérifiée »", detail[0])
        self.assertIn("jamais verrouillée", nfc_card.PROMPT_READY[1][0])
        self.assertIn("Appuyez sur Entrée une fois la carte retirée.", nfc_card.PROMPT_READY[1][0])
        self.assertIn("Press Enter once the card is off.", nfc_card.PROMPT_READY[1][1])
        self.assertIn("Appuyez sur Entrée une fois la carte retirée.", nfc_card.PROMPT_WRITTEN[1][0])
        self.assertIn("« Carte reçue »", nfc_card.PROMPT_TOUCH_AGAIN[1][0])
        self.assertEqual(nfc_card.PROMPT_TOUCH_AGAIN[0][0], "Posez la carte de nouveau au dos du téléphone")
        self.assertEqual(nfc_card.PROMPT_DONE[0][0], "Retirez la carte : vous n'en avez plus besoin")
        self.assertIn("UIA_NFC_CARD=1", nfc_card.GATE[0])
        self.assertIn("UIA_NFC_CARD=1", nfc_card.GATE[1])

    def prompted(self, *args) -> list[str]:
        ctx = Context("nfc_card", Phone(), {"_path": ""})
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            nfc_card.prompt(ctx, *args)
        return out.getvalue().split("\n")

    def test_prompt_is_a_box_between_blank_lines(self):
        lines = self.prompted(nfc_card.PROMPT_WRITE)
        self.assertEqual(lines[0], "")
        self.assertEqual(lines[-2:], ["", ""])
        self.assertTrue(lines[1].strip().startswith("╔═"))
        self.assertEqual(lines[2].strip(), "║ 👉 🪪 POSEZ LA CARTE AU DOS DU TÉLÉPHONE")
        self.assertIn("« Carte écrite et vérifiée »", lines[3])
        self.assertIn("Attente : 60 s, sans touche à presser.", lines[3])
        self.assertTrue(lines[4].strip().startswith("╚═"))

    def test_prompt_without_timeout_names_no_wait(self):
        lines = self.prompted(nfc_card.PROMPT_DONE, None, nfc_card.REMOVE)
        self.assertEqual(lines[2].strip(), "║ ✋ RETIREZ LA CARTE : VOUS N'EN AVEZ PLUS BESOIN")
        self.assertFalse(any("Attente" in line for line in lines))
        self.assertEqual(len([line for line in lines if line.strip().startswith("║")]), 1)

    def test_prompt_in_english(self):
        lang.set_lang("en")
        lines = self.prompted(nfc_card.PROMPT_TOUCH_AGAIN)
        self.assertEqual(lines[2].strip(), "║ 👉 🪪 LAY THE CARD AGAIN ON THE BACK OF THE PHONE")
        self.assertIn("Waiting 60 s, no key to press.", lines[3])

    def test_card_text_is_typable_and_unique_to_the_second(self):
        text = nfc_card.card_text()
        self.assertRegex(text, r"^UIA NFC \d{8}-\d{6}$")
        from uia.textinput import check_typable

        check_typable(text)


# The home screen under the notice (bounds of tests/fixtures/nfc_received_notice.xml), and the
# sync banner's close button, which carries the same content-desc in a row of its own
NOTICE_ON_HOME = (
    node(rid=app.HOME_ID),
    node(nfc.RECEIVED_NOTICE, cls="android.widget.TextView", bounds="[56,133][735,203]"),
    node(desc=nfc.RECEIVED_NOTICE_CLOSE, cls="android.widget.Button", bounds="[1305,136][1386,196]"),
    node(desc=nfc.RECEIVED_NOTICE_CLOSE, cls="android.widget.Button", bounds="[1305,400][1386,460]"),
)


class TimeoutTest(unittest.TestCase):
    def test_sixty_seconds_per_step(self):
        self.assertEqual(nfc_card.CARD_TIMEOUT, 60.0)

    def test_wait_card_returns_what_poll_finds(self):
        answers = iter([None, None, ("written", "ok")])
        ctx = Context("nfc_card", Phone(), {"_path": ""})
        with fast_clock():
            self.assertEqual(nfc_card.wait_card(ctx, "a", "x", lambda: next(answers)), ("written", "ok"))

    def test_wait_card_gives_up_after_sixty_seconds_naming_the_step(self):
        polls = []
        ctx = Context("nfc_card", Phone(), {"_path": ""})
        with fast_clock(), self.assertRaises(UiTimeout) as caught:
            nfc_card.wait_card(ctx, "b (carte reçue)", "« Carte reçue »", lambda: polls.append(1))
        message = str(caught.exception)
        self.assertIn("étape b (carte reçue", message)
        self.assertIn("« Carte reçue »", message)
        self.assertIn("60 s", message)
        self.assertEqual(len(polls), 61)  # deadline at 0 + 60; one read per clock second, the last at 61

    def test_write_timeout_cancels_the_armed_write(self):
        d = Phone()
        d.dump = lambda retries=3: parse_dump(dump(node(nfc.APPROACH_TITLE), node(nfc.APPROACH_WAITING)))
        ctx = Context("nfc_card", d, {"_path": ""})
        cancelled = []
        out = io.StringIO()
        with (
            mock.patch.object(nfc_card.app, "reset_to_home", lambda d, timeout=30: None),
            mock.patch.object(nfc, "open_text_editor", lambda d, text, home=None: None),
            mock.patch.object(nfc, "tick_open_app", lambda d: None),
            mock.patch.object(nfc, "arm", lambda d: None),
            mock.patch.object(nfc, "cancel_approach", lambda d: cancelled.append(True)),
            fast_clock(),
            contextlib.redirect_stdout(out),
            self.assertRaises(UiTimeout) as caught,
        ):
            nfc_card.CardRun(ctx).write()
        self.assertEqual(cancelled, [True])
        self.assertIn("étape a", str(caught.exception))
        self.assertIn(f"attendu « {nfc.APPROACH_WRITTEN_TITLE} »", str(caught.exception))
        self.assertIn("POSEZ LA CARTE AU DOS DU TÉLÉPHONE", out.getvalue())
        self.assertIn("❌ rien en 60 s (carte non touchée ?)", out.getvalue())
        self.assertTrue(out.getvalue().endswith("    ✋ Retirez la carte du téléphone.\n"))

    def note_step(self, *titles: str) -> tuple[list[str], int]:
        """Step c on a phone whose note title field reads titles in turn, then the last; (log lines, title reads).

        The note list and the note's opening are replaced: open_note gives
        an empty field, as when the title is not filled in yet.
        """
        app = nfc_card.app
        title = "UIA NFC 20260102-100000"
        reads = list(titles)
        count = 0

        def title_dump(retries=3):
            nonlocal count
            count += 1
            text = reads.pop(0) if len(reads) > 1 else reads[0]
            return parse_dump(dump(node(nfc.NOTE_IMPORTED.format(title=title)), node(text, rid=app.NOTE_TITLE_ID)))

        d = Phone()
        d.dump = title_dump
        ctx = Context("nfc_card", d, {"_path": ""})
        logged: list[str] = []
        ctx.log = logged.append
        empty_field = parse_dump(dump(node("", rid=app.NOTE_TITLE_ID)))[0]
        with (
            mock.patch.object(nfc_card, "card_text", lambda: title),
            mock.patch.object(app, "tap_in_view", lambda d, **criteria: None),
            mock.patch.object(app, "reset_to_home", lambda d: []),
            mock.patch.object(app, "open_notes_list", lambda d, home=None: []),
            mock.patch.object(app, "open_note", lambda d, title: empty_field),
            mock.patch.object(nfc, "delete_own_note", lambda ctx, title: None),
            fast_clock(),
        ):
            nfc_card.CardRun(ctx).note()
        return logged, count - 1  # the first read finds the import message

    def test_note_title_is_read_until_it_fills(self):
        logged, reads = self.note_step("", "", "UIA NFC 20260102-100000")
        self.assertIn("note « UIA NFC 20260102-100000 » trouvée et ouverte", logged)
        self.assertEqual(reads, 2)  # the field read empty once more, then filled

    def test_note_title_that_never_fills_fails_naming_it(self):
        with self.assertRaisesRegex(UiError, "titre de la note : '', attendu 'UIA NFC 20260102-100000'"):
            self.note_step("")

    def test_received_without_the_text_names_what_is_missing(self):
        d = Phone()
        d.dump = lambda retries=3: parse_dump(dump(node(nfc.RECEIVED_HEADING), node("une autre carte")))
        ctx = Context("nfc_card", d, {"_path": ""})
        out = io.StringIO()
        with (
            mock.patch.object(nfc_card.app, "reset_to_home", lambda d: []),
            mock.patch.object(nfc_card.chat, "home", lambda d: None),
            fast_clock(),
            contextlib.redirect_stdout(out),
            self.assertRaises(UiError) as caught,
        ):
            nfc_card.CardRun(ctx).received()
        self.assertNotIsInstance(caught.exception, UiTimeout)
        self.assertIn("sans « UIA NFC", str(caught.exception))
        self.assertIn("POSEZ LA CARTE DE NOUVEAU AU DOS DU TÉLÉPHONE", out.getvalue())
        self.assertTrue(out.getvalue().endswith("    ✋ Retirez la carte du téléphone.\n"))
        self.assertNotIn("VOUS N'EN AVEZ PLUS BESOIN", out.getvalue())

    def test_received_notice_fails_at_the_first_read_that_shows_it(self):
        # The app's own screen: the write wizard under the notice of a card it does not open by itself
        notice = (FIXTURES / "nfc_received_notice.xml").read_text(encoding="utf-8")
        reads: list[int] = []
        d = Phone()

        def read(retries=3):
            reads.append(1)
            return parse_dump(notice if len(reads) > 1 else dump(node(nfc.WIZARD_QUESTION)))

        d.dump = read
        ctx = Context("nfc_card", d, {"_path": ""})
        order: list[str] = []
        out = io.StringIO()
        with (
            mock.patch.object(nfc_card.app, "reset_to_home", lambda d: order.append("reset_to_home") or []),
            mock.patch.object(nfc_card.chat, "home", lambda d: order.append("home")),
            fast_clock(),
            contextlib.redirect_stdout(out),
            self.assertRaises(UiError) as caught,
        ):
            nfc_card.CardRun(ctx).received()
        self.assertEqual(order, ["reset_to_home", "home"])
        self.assertNotIsInstance(caught.exception, UiTimeout)
        self.assertIn(
            f"l'app montre l'avis « {nfc.RECEIVED_NOTICE} » au lieu de « Carte reçue »", str(caught.exception)
        )
        self.assertIn("rien à toucher, pas même « Ouvrir »", str(caught.exception))
        self.assertEqual(len(reads), 2)
        # The notice's own close button (the fixture's, centre 1345,166) is tapped, no other
        self.assertEqual([c for c in d.calls if "tap" in c], [("shell", "input", "tap", "1345", "166")])
        self.assertIn("    ✅ carte détectée", out.getvalue())
        self.assertNotIn("rien en 60 s", out.getvalue())
        self.assertTrue(out.getvalue().endswith("    ✋ Retirez la carte du téléphone.\n"))

    def test_received_closes_a_notice_left_on_the_home_screen_before_home(self):
        # A notice shown before step b stays over every route: closed on the home screen, before HOME
        d = Phone()
        ctx = Context("nfc_card", d, {"_path": ""})
        run_ = nfc_card.CardRun(ctx)
        home = parse_dump(dump(*NOTICE_ON_HOME))
        # The reads once the card is laid: the home screen, then « Carte reçue », under the notice until it is closed
        screens = iter([[NOTICE_ON_HOME[0]], [node(nfc.RECEIVED_HEADING), node(run_.text)]])

        def read(retries=3):
            notice = [] if ("HOME",) in d.calls and d.calls[0][1:3] == ("input", "tap") else list(NOTICE_ON_HOME[1:3])
            return parse_dump(dump(*notice, *next(screens)))

        d.dump = read
        with (
            mock.patch.object(nfc_card.app, "reset_to_home", lambda d: home),
            mock.patch.object(nfc_card.chat, "home", lambda d: d.calls.append(("HOME",))),
            fast_clock(),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            run_.received()
        self.assertEqual(d.calls, [("shell", "input", "tap", "1345", "166"), ("HOME",)])

    def test_received_resets_without_the_round_trip_of_the_card_read(self):
        # The step's one round trip by the home screen is kept for the read once the card is laid
        d = Phone()
        ctx = Context("nfc_card", d, {"_path": ""})
        run_ = nfc_card.CardRun(ctx)
        left: list[int | None] = []

        def read(retries=3):
            left.append(d.recoveries_left)
            return parse_dump(dump(node(nfc.RECEIVED_HEADING), node(run_.text)))

        d.dump = read
        with (
            mock.patch.object(nfc_card.app, "reset_to_home", lambda d: left.append(d.recoveries_left) or []),
            mock.patch.object(nfc_card.chat, "home", lambda d: None),
            fast_clock(),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            run_.received()
        self.assertEqual(left, [0, 1])

    def test_received_notice_in_english(self):
        lang.set_lang("en")
        self.addCleanup(lang.reset)
        d = Phone()
        d.dump = lambda retries=3: parse_dump(dump(node(nfc.RECEIVED_NOTICE)))
        ctx = Context("nfc_card", d, {"_path": ""})
        with (
            mock.patch.object(nfc_card.app, "reset_to_home", lambda d: []),
            mock.patch.object(nfc_card.chat, "home", lambda d: None),
            fast_clock(),
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaisesRegex(UiError, "step b: the app shows the notice « Contenu NFC reçu, non vérifié. »"),
        ):
            nfc_card.CardRun(ctx).received()


class ReceivedNoticeCloseTest(unittest.TestCase):
    def test_the_close_button_in_the_notice_row(self):
        close = nfc.received_notice_close(parse_dump(dump(*NOTICE_ON_HOME)))
        self.assertEqual(close.center, (1345, 166))

    def test_none_without_the_notice(self):
        self.assertIsNone(nfc.received_notice_close(parse_dump(dump(NOTICE_ON_HOME[0], NOTICE_ON_HOME[3]))))

    def test_close_taps_nothing_without_the_notice(self):
        d = Phone()
        self.assertFalse(nfc.close_received_notice(d, parse_dump(dump(NOTICE_ON_HOME[0]))))
        self.assertEqual(d.calls, [])


class ApproachOutcomeTest(unittest.TestCase):
    def outcome(self, *nodes: str):
        return nfc.approach_outcome(parse_dump(dump(*nodes)))

    def test_running(self):
        self.assertIsNone(self.outcome(node(nfc.APPROACH_TITLE), node(nfc.APPROACH_WAITING)))

    def test_written_and_unverified(self):
        self.assertEqual(self.outcome(node(nfc.RESULT_WRITTEN)), ("written", nfc.RESULT_WRITTEN))
        self.assertEqual(self.outcome(node(nfc.RESULT_UNVERIFIED))[0], "unverified")

    def test_failure_carries_the_advice(self):
        kind, text = self.outcome(
            node("Cette carte est en lecture seule."),
            node("Cette carte est verrouillée : prenez-en une autre."),
            node(nfc.APPROACH_RETRY, cls=BUTTON),
        )
        self.assertEqual(kind, "failed")
        self.assertEqual(text, "Cette carte est en lecture seule. Cette carte est verrouillée : prenez-en une autre.")
        kind, text = self.outcome(
            node("La carte n'a pas pu être écrite : réessayez."), node(nfc.APPROACH_RETRY, cls=BUTTON)
        )
        self.assertEqual(text, "La carte n'a pas pu être écrite : réessayez.")


class WizardNodesTest(unittest.TestCase):
    def test_open_app_box_is_the_last_box_before_submit(self):
        nodes = parse_dump(
            dump(
                node("", cls="android.widget.EditText", bounds="[0,100][900,300]"),
                node("", cls="android.widget.CheckBox", bounds="[0,400][60,460]"),
                node("", cls="android.widget.CheckBox", bounds="[0,600][60,660]"),
                node(nfc.SUBMIT, cls=BUTTON),
                node("", cls="android.widget.CheckBox", bounds="[0,900][60,960]"),
            )
        )
        self.assertEqual(nfc.open_app_box(nodes).index, 2)
        self.assertIsNone(nfc.open_app_box(parse_dump(dump(node("", cls="android.widget.CheckBox")))))

    def test_open_app_box_with_its_label(self):
        nodes = parse_dump(
            dump(
                node(nfc.OPEN_APP, cls="android.widget.CheckBox"),
                node("", cls="android.widget.CheckBox"),
                node(nfc.SUBMIT, cls=BUTTON),
            )
        )
        self.assertEqual(nfc.open_app_box(nodes).index, 0)

    def test_text_field_is_the_first_visible_edit_text(self):
        nodes = parse_dump(
            dump(
                node("", cls="android.widget.EditText", bounds="[0,0][0,0]"),
                node("", cls="android.widget.EditText", bounds="[0,100][900,300]"),
                node("fr", cls="android.widget.EditText", bounds="[0,400][300,480]"),
            )
        )
        self.assertEqual(nfc.text_field(nodes).index, 1)

    def test_checked_format(self):
        def radio(label, checked):
            return parent(
                node(label, cls=TEXT_VIEW),
                cls="android.widget.RadioButton",
            ).replace('bounds="[0,0][1000,200]"', f'bounds="[0,0][1000,200]" checkable="true" checked="{checked}"')

        nodes = parse_dump(
            tree(
                radio(nfc.GEO_FORMATS[0], "true"),
                radio(nfc.GEO_FORMATS[1], "false"),
                radio(nfc.GEO_FORMATS[2], "false"),
            )
        )
        self.assertEqual(nfc.checked_format(nodes), 0)
        unexposed = parse_dump(tree(*(radio(f, "false") for f in nfc.GEO_FORMATS)))
        self.assertIsNone(nfc.checked_format(unexposed))


FIXTURES = Path(__file__).resolve().parent / "fixtures"
# Step 1 of the write wizard as a phone dumped it: « Texte » under the sticky
# footer; then the same page moved up, « Texte » above the footer.
CHOOSE = (FIXTURES / "nfc_write_choose.xml").read_text(encoding="utf-8")
CHOOSE_SCROLLED = (FIXTURES / "nfc_write_choose_scrolled.xml").read_text(encoding="utf-8")
SWIPE_IN_PAGE = ("shell", "input", "swipe", "720", "1131", "720", "786", "400")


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
        return [c for c in self.calls if c[1:3] in (("input", "tap"), ("input", "swipe"))]


class WriterTileTest(unittest.TestCase):
    """Step-1 tiles: found by their label inside the button's text, tapped only above the footer."""

    def test_tile_text_is_label_then_hint(self):
        nodes = parse_dump(CHOOSE)
        tile = nfc.writer_tile(nodes, nfc.WRITER_TEXT)
        self.assertEqual(tile.text, "Texte Texte brut ; une app NFC l'affiche")
        self.assertEqual(tile.bounds, (56, 1890, 703, 2401))
        self.assertEqual(find_texts(nodes, nfc.WRITER_TEXT), [])  # the exact text the old lookup waited for
        self.assertTrue(nfc.writer_tile(nodes, nfc.WRITER_GEO).text.startswith("Point géographique Un point"))
        self.assertTrue(nfc.writer_tile(nodes, "Note").text.startswith("Note Une note ERPLibre"))
        self.assertIsNone(nfc.writer_tile(nodes, "Text"))
        self.assertIsNone(nfc.writer_tile(nodes, "Inventé"))

    def test_tile_exposed_as_its_own_label(self):
        nodes = parse_dump(dump(node("Texte", cls=TEXT_VIEW, bounds="[56,1890][703,1950]")))
        self.assertEqual(nfc.writer_tile(nodes, nfc.WRITER_TEXT).index, 0)

    def test_footer_and_reach_band(self):
        nodes = parse_dump(CHOOSE)
        self.assertEqual(nfc.footer(nodes).bounds, (0, 1820, 1440, 2282))
        tile = nfc.writer_tile(nodes, nfc.WRITER_TEXT)
        self.assertEqual(nfc.reach_band(nodes, tile, 2390), (98, 1820))
        continuer = [n for n in nodes if n.text == nfc.CONTINUE][0]
        self.assertEqual(nfc.reach_band(nodes, continuer, 2390), (98, 2390))
        self.assertEqual(nfc.reach_band(parse_dump(dump(node("x"))), None, 2390), (0, 2390))

    def test_tile_under_the_footer_is_scrolled_up_inside_the_page_then_tapped(self):
        d = Screens(CHOOSE, CHOOSE_SCROLLED)
        with fast_clock():
            tapped = nfc.tap_found(d, lambda nodes: nfc.writer_tile(nodes, nfc.WRITER_TEXT), nfc.WRITER_TEXT)
        self.assertEqual(tapped.bounds, (56, 1490, 703, 2001))
        # One swipe from 60 % to 40 % of the page between the title bar (98) and the footer (1820),
        # then the tap at the tile's centre, above the footer's top
        self.assertEqual(d.gestures(), [SWIPE_IN_PAGE, ("shell", "input", "tap", "379", "1745")])

    def test_swipe_x_sets_the_column_of_the_swipes(self):
        d = Screens(CHOOSE, CHOOSE_SCROLLED)
        with fast_clock():
            nfc.tap_found(
                d, lambda nodes: nfc.writer_tile(nodes, nfc.WRITER_TEXT), nfc.WRITER_TEXT, swipe_x=lambda nodes, w: 22
            )
        self.assertEqual(d.gestures()[0], ("shell", "input", "swipe", "22", "1131", "22", "786", "400"))

    def test_tile_already_above_the_footer_is_tapped_at_once(self):
        d = Screens(CHOOSE)
        with fast_clock():
            nfc.tap_found(d, lambda nodes: nfc.writer_tile(nodes, "Contact"), "Contact")
        self.assertEqual(d.gestures(), [("shell", "input", "tap", "379", "1606")])

    def test_tile_never_clear_of_the_footer_fails_naming_it(self):
        # The page never moves: the search stops after app.STILL_SWIPES swipes that change nothing
        d = Screens(CHOOSE)
        with fast_clock(), self.assertRaises(UiError) as caught:
            nfc.tap_found(d, lambda nodes: nfc.writer_tile(nodes, nfc.WRITER_TEXT), nfc.WRITER_TEXT)
        self.assertEqual(d.gestures(), [SWIPE_IN_PAGE] * app.STILL_SWIPES)
        self.assertIn("pas atteignable : Texte", str(caught.exception))

    def test_node_above_the_page_is_brought_down(self):
        above = dump(
            node(bounds="[0,98][1440,2394]", extra='scrollable="true"'),
            node("haut", bounds="[0,40][500,90]"),
        )
        d = Screens(
            above,
            dump(node(bounds="[0,98][1440,2394]", extra='scrollable="true"'), node("haut", bounds="[0,300][500,360]")),
        )
        with fast_clock():
            nfc.scroll_into_view(d, "haut", text="haut")
        # No footer, no navigation bar: the band is the page down to the screen's bottom (98 to 2712),
        # swiped from 40 % to 60 % of it
        self.assertEqual(d.gestures(), [("shell", "input", "swipe", "720", "1143", "720", "1666", "400")])

    def test_footer_button_reads_in_view_under_the_footer_top(self):
        d = Screens(CHOOSE)
        self.assertEqual(nfc.scroll_into_view(d, nfc.CONTINUE, text=nfc.CONTINUE).text, nfc.CONTINUE)
        self.assertEqual(d.gestures(), [])

    def test_open_writer_picks_the_tile_above_the_footer(self):
        picked = CHOOSE_SCROLLED.replace(
            'text="Continuer" resource-id="" class="android.widget.Button" package="ca.erplibre.home" '
            'content-desc="" checkable="false" checked="false" clickable="true" enabled="false"',
            'text="Continuer" resource-id="" class="android.widget.Button" package="ca.erplibre.home" '
            'content-desc="" checkable="false" checked="false" clickable="true" enabled="true"',
        )
        self.assertNotEqual(picked, CHOOSE_SCROLLED)
        step2 = dump(node(nfc.SUBMIT, cls=BUTTON, bounds="[56,2026][1386,2212]"))
        # Écrire's read, then the question's read, which serves as the tile's first look
        d = Screens(CHOOSE, CHOOSE, CHOOSE_SCROLLED, picked, step2)
        with fast_clock():
            nfc.open_writer(d, nfc.WRITER_TEXT)
        self.assertEqual(
            d.gestures(),
            [
                ("shell", "input", "tap", "645", "705"),  # Écrire
                SWIPE_IN_PAGE,
                ("shell", "input", "tap", "379", "1745"),  # Texte
                ("shell", "input", "tap", "721", "2119"),  # Continuer
            ],
        )


def find_texts(nodes, text):
    return [n for n in nodes if n.text == text]


def fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


# The approach overlay over step 2 of the wizard, shaped like a phone's dump
# (the AlertDialog that scrolls, the tool screen and its footer under it,
# the bottom navigation): WAITING armed, « Annuler » in its header;
# WRITTEN_OLD a write checked by an app built before the outcome headings,
# « Approchez la carte » kept and « Terminé » below the screen (empty
# bounds); WRITTEN and FAILED the outcome headings, scrolled to the buttons.
# The tool screen under it still reads the last result « Carte écrite et
# vérifiée. », hidden.
WAITING = fixture("nfc_approach_waiting.xml")
WRITTEN_OLD = fixture("nfc_approach_written_old.xml")
WRITTEN = fixture("nfc_approach_written.xml")
FAILED = fixture("nfc_approach_failed.xml")
EDITOR = dump(node(nfc.SUBMIT, cls=BUTTON, bounds="[56,2026][1386,2212]"))
# A long swipe, from 75 % to 25 % of the overlay, from its top (98) to the screen's bottom (2712):
# the button lies below the screen, never yet seen on it (app.Approach)
SWIPE_IN_OVERLAY = ("shell", "input", "swipe", "720", "2058", "720", "751", "400")


def tap(x: int, y: int) -> tuple[str, ...]:
    return ("shell", "input", "tap", str(x), str(y))


class ApproachOverlayTest(unittest.TestCase):
    """The overlay found by its heading, its outcome read inside it, its buttons tapped once in view."""

    def test_heading_by_id_whatever_it_reads(self):
        for xml, title in (
            (WAITING, nfc.APPROACH_TITLE),
            (WRITTEN_OLD, nfc.APPROACH_TITLE),
            (WRITTEN, nfc.APPROACH_WRITTEN_TITLE),
            (FAILED, nfc.APPROACH_FAILED_TITLE),
        ):
            nodes = parse_dump(xml)
            self.assertEqual(nfc.approach_title(nodes).text, title)
            self.assertEqual(nfc.approach_overlay(nodes).class_name, "android.app.AlertDialog")
        self.assertIsNone(nfc.approach_title(parse_dump(EDITOR)))
        self.assertIsNone(nfc.approach_overlay(parse_dump(EDITOR)))

    def test_heading_by_text_without_id(self):
        for title in nfc.APPROACH_TITLES:
            self.assertEqual(nfc.approach_title(parse_dump(dump(node("x"), node(title)))).text, title)
        self.assertIsNone(nfc.approach_title(parse_dump(dump(node(nfc.RESULT_WRITTEN)))))

    def test_outcome_read_inside_the_overlay(self):
        self.assertIsNone(nfc.approach_outcome(parse_dump(WAITING)))  # the tool's hidden result is not it
        self.assertEqual(nfc.approach_outcome(parse_dump(WRITTEN_OLD)), ("written", nfc.RESULT_WRITTEN))
        self.assertEqual(nfc.approach_outcome(parse_dump(WRITTEN)), ("written", nfc.RESULT_WRITTEN))
        self.assertEqual(len(find_texts(parse_dump(WRITTEN), nfc.APPROACH_WRITTEN_HINT)), 1)
        self.assertEqual(
            nfc.approach_outcome(parse_dump(FAILED)),
            ("failed", "Cette carte est en lecture seule. Cette carte est verrouillée : prenez-en une autre."),
        )

    def test_outcome_heading_without_its_result_line(self):
        # The result line left out of the dump: the heading alone gives the outcome.
        bare = WRITTEN.replace('text="Carte écrite et vérifiée."', 'text=""')
        self.assertEqual(nfc.approach_outcome(parse_dump(bare)), ("written", nfc.APPROACH_WRITTEN_TITLE))
        unverified = bare.replace(f'text="{nfc.APPROACH_WRITTEN_TITLE}"', f'text="{nfc.APPROACH_UNVERIFIED_TITLE}"')
        self.assertEqual(nfc.approach_outcome(parse_dump(unverified)), ("unverified", nfc.APPROACH_UNVERIFIED_TITLE))

    def test_buttons_are_the_overlays(self):
        self.assertEqual(nfc.approach_button(parse_dump(WAITING), nfc.APPROACH_CANCEL).bounds, (1150, 126, 1400, 231))
        self.assertFalse(nfc.approach_button(parse_dump(WRITTEN_OLD), nfc.APPROACH_DONE).visible)
        self.assertEqual(nfc.approach_button(parse_dump(FAILED), nfc.APPROACH_BACK).bounds, (84, 2480, 1358, 2640))
        self.assertIsNone(nfc.approach_button(parse_dump(WRITTEN), nfc.APPROACH_BACK))

    def test_reach_band_is_the_overlay(self):
        # The overlay covers the wizard's footer (top 1981) and the bottom navigation (top 2390).
        nodes = parse_dump(WRITTEN)
        done = nfc.approach_button(nodes, nfc.APPROACH_DONE)
        self.assertEqual(nfc.reach_band(nodes, done, 2390), (98, 2712))

    def test_arm_accepts_any_heading(self):
        # A card already on the phone: the heading reads the outcome by the first dump.
        d = Screens(EDITOR, WRITTEN)
        with fast_clock():
            nfc.arm(d)
        self.assertEqual(d.gestures(), [tap(721, 2119)])

    def test_done_below_the_screen_is_scrolled_into_view_then_tapped(self):
        d = Screens(WRITTEN_OLD, WRITTEN, EDITOR)
        with fast_clock():
            nfc.close_approach(d)
        self.assertEqual(d.gestures(), [SWIPE_IN_OVERLAY, tap(721, 2360)])

    def test_done_under_the_navigation_bar_is_tapped_inside_the_overlay(self):
        lower = WRITTEN.replace("[84,2280][1358,2440]", "[84,2420][1358,2580]")
        d = Screens(lower, EDITOR)
        with fast_clock():
            nfc.close_approach(d)
        self.assertEqual(d.gestures(), [tap(721, 2500)])

    def test_overlay_left_open_fails_after_three_taps(self):
        d = Screens(WRITTEN)
        with fast_clock(), self.assertRaises(UiTimeout) as caught:
            nfc.close_approach(d)
        self.assertIn("écran d'approche toujours ouvert après 3 appuis sur « Terminé »", str(caught.exception))
        self.assertEqual(d.gestures(), [tap(721, 2360)] * nfc.TAP_ATTEMPTS)

    def test_a_lost_tap_is_sent_again(self):
        # The first tap leaves the overlay as it was (the WebView made no click of it); the second closes it.
        d = Screens(*[WRITTEN] * 6, EDITOR)
        with fast_clock():
            nfc.close_approach(d)
        self.assertEqual(d.gestures(), [tap(721, 2360)] * 2)

    def test_a_tap_that_lands_is_not_sent_again(self):
        d = Screens(WRITTEN, EDITOR)
        with fast_clock():
            nfc.close_approach(d)
        self.assertEqual(d.gestures(), [tap(721, 2360)])

    def test_button_gone_without_the_effect_is_waited_on_not_tapped_again(self):
        # « Réessayer » gone while the heading still reads the failure: the run is restarting.
        gone = FAILED.replace(f'text="{nfc.APPROACH_RETRY}"', 'text=""')
        d = Screens(FAILED, *[gone] * 5, WAITING)
        with fast_clock():
            nfc.retry_approach(d)
        self.assertEqual(d.gestures(), [tap(721, 2360)])

    def test_back_and_retry_after_a_failure(self):
        d = Screens(FAILED, EDITOR)
        with fast_clock():
            nfc.back_from_approach(d)
        self.assertEqual(d.gestures(), [tap(721, 2560)])
        d = Screens(FAILED, FAILED, WAITING)
        with fast_clock():
            nfc.retry_approach(d)
        self.assertEqual(d.gestures(), [tap(721, 2360)])

    def test_cancel_closes_the_overlay_and_reads_the_write_button_enabled(self):
        d = Screens(WAITING, EDITOR)
        with fast_clock():
            nfc.cancel_approach(d)
        self.assertEqual(d.gestures(), [tap(1275, 178)])


class GaugeTest(unittest.TestCase):
    """The gauge « Place utilisée », exposed as nodes of its own or as one merged node."""

    def test_merged_into_one_node_as_a_phone_dumped_it(self):
        nodes = parse_dump(fixture("nfc_gauge_merged.xml"))
        self.assertTrue(nfc.gauge(nodes).text.startswith("Place utilisée20 octets"))
        self.assertEqual(nfc.gauge_size(nodes), "20 octets")
        self.assertEqual(find_texts(nodes, nfc.GAUGE_TITLE), [])  # the exact text the old lookup waited for

    def test_nodes_of_its_own(self):
        nodes = parse_dump(dump(node(nfc.GAUGE_TITLE, cls=TEXT_VIEW), node("20 / 868 octets", cls=TEXT_VIEW)))
        self.assertEqual(nfc.gauge(nodes).text, nfc.GAUGE_TITLE)
        self.assertEqual(nfc.gauge_size(nodes), "20 / 868 octets")

    def test_title_as_content_desc_and_no_size(self):
        nodes = parse_dump(dump(node("", desc=nfc.GAUGE_TITLE)))
        self.assertIsNotNone(nfc.gauge(nodes))
        self.assertIsNone(nfc.gauge_size(nodes))
        self.assertIsNone(nfc.gauge(parse_dump(dump(node("Autre")))))


class HistoryAndTemplatesTest(unittest.TestCase):
    def test_history_entries_are_the_buttons_holding_an_entry_title(self):
        entry = parent(
            node("2026-01-02 10:00", cls=TEXT_VIEW),
            node("NTAG215 · 04:A2:…:80", cls=TEXT_VIEW),
            node("Texte · bonjour", cls=TEXT_VIEW),
            cls=BUTTON,
            bounds="[0,500][1000,700]",
        )
        nodes = parse_dump(
            tree(
                node(nfc.PANEL_READ, cls=BUTTON),
                node(nfc.PANEL_HISTORY, cls=BUTTON),
                entry,
                entry.replace("[0,500][1000,700]", "[0,700][1000,900]"),
                node("Une action", cls=BUTTON, bounds="[0,950][500,1050]"),
            )
        )
        found = nfc.history_entry_buttons(nodes)
        self.assertEqual(len(found), 2)
        self.assertTrue(all(n.class_name == BUTTON for n in found))
        self.assertEqual(nfc.history_entry_buttons(parse_dump(dump(node(nfc.HISTORY_EMPTY)))), [])

    def test_template_delete_button_of_the_named_row(self):
        def row(name):
            return node(name, cls=TEXT_VIEW) + "".join(
                node(label, cls=BUTTON) for label in ("Charger", "Renommer", nfc.TEMPLATE_DELETE)
            )

        nodes = parse_dump(dump(row("uia-nfc-other"), row("uia-nfc-20260102-100000"), row("modele")))
        button = nfc.template_delete_button(nodes, "uia-nfc-20260102-100000")
        self.assertEqual(button.index, 7)
        self.assertIsNone(nfc.template_delete_button(nodes, "absent"))
        twice = parse_dump(dump(row("uia-nfc-x"), row("uia-nfc-x")))
        self.assertIsNone(nfc.template_delete_button(twice, "uia-nfc-x"))

    def test_template_name_is_unique_and_typable(self):
        self.assertRegex(nfc_ui.template_name(), r"^uia-nfc-\d{8}-\d{6}$")


class ConfirmDialogTest(unittest.TestCase):
    def test_other_message_is_cancelled_not_confirmed(self):
        d = RecordingDevice()
        d.dump = lambda retries=3: parse_dump(
            dump(node("Effacer tout ?", rid=nfc.DIALOG_MESSAGE), node("OK", rid=nfc.DIALOG_OK, cls=BUTTON))
        )
        with self.assertRaises(UiError):
            nfc.confirm_dialog(d, nfc.TEMPLATE_DELETE_CONFIRM.format(name="uia-nfc-x"))
        self.assertEqual([c for c in d.calls if "tap" in c], [])
        self.assertIn(("shell", "input", "keyevent", "4"), d.calls)

    def test_expected_message_is_confirmed(self):
        d = RecordingDevice()
        expected = nfc.TEMPLATE_DELETE_CONFIRM.format(name="uia-nfc-x")
        d.dump = lambda retries=3: parse_dump(
            dump(
                node(expected, rid=nfc.DIALOG_MESSAGE),
                node("OK", rid=nfc.DIALOG_OK, cls=BUTTON, bounds="[10,10][110,60]"),
            )
        )
        nfc.confirm_dialog(d, expected)
        self.assertIn(("shell", "input", "tap", "60", "35"), d.calls)


class NoteDeleteDialogTest(unittest.TestCase):
    """The note list's delete dialog, an HTML dialog of the WebView: its title names the note."""

    TITLE = "uia-note-20260102-100000"

    def device(self, *nodes: str) -> RecordingDevice:
        d = RecordingDevice()
        d.dump = lambda retries=3: parse_dump(dump(*nodes))
        return d

    @staticmethod
    def taps(d: RecordingDevice) -> list[tuple[str, ...]]:
        return [c for c in d.calls if "tap" in c]

    def test_taps_supprimer_partout_when_offered(self):
        d = self.device(
            node(nfc.DELETE_NOTE_TITLE.format(title=self.TITLE), cls=TEXT_VIEW),
            node(nfc.DELETE_EVERYWHERE, cls=BUTTON, bounds="[10,100][210,150]"),
            node("Oublier sur ce téléphone", cls=BUTTON, bounds="[10,200][210,250]"),
            node("Annuler", cls=BUTTON, bounds="[10,300][210,350]"),
        )
        self.assertEqual(nfc.confirm_note_delete(d, self.TITLE), "Supprimer partout")
        self.assertEqual(self.taps(d), [("shell", "input", "tap", "110", "125")])

    def test_taps_supprimer_for_a_note_odoo_never_saw(self):
        d = self.device(
            node(nfc.DELETE_NOTE_TITLE.format(title=self.TITLE), cls=TEXT_VIEW),
            node(nfc.DELETE_PLAIN, cls=BUTTON, bounds="[10,100][210,150]"),
            node("Annuler", cls=BUTTON, bounds="[10,300][210,350]"),
        )
        self.assertEqual(nfc.confirm_note_delete(d, self.TITLE), "Supprimer")
        self.assertEqual(self.taps(d), [("shell", "input", "tap", "110", "125")])

    def test_refuses_a_dialog_for_another_title(self):
        d = self.device(
            node("Supprimer « autre » ?", cls=TEXT_VIEW),
            node(nfc.DELETE_EVERYWHERE, cls=BUTTON),
            node("Annuler", cls=BUTTON),
        )
        with self.assertRaises(UiError) as raised:
            nfc.confirm_note_delete(d, self.TITLE)
        self.assertIn("Supprimer « autre » ?", str(raised.exception))
        self.assertEqual(self.taps(d), [])
        self.assertIn(("shell", "input", "keyevent", "4"), d.calls)

    def test_refuses_a_native_dialog(self):
        d = self.device(
            node("Effacer tout ?", rid=nfc.DIALOG_MESSAGE),
            node("OK", rid=nfc.DIALOG_OK, cls=BUTTON),
        )
        with self.assertRaises(UiError) as raised:
            nfc.confirm_note_delete(d, self.TITLE)
        self.assertIn("Effacer tout ?", str(raised.exception))
        self.assertEqual(self.taps(d), [])
        self.assertIn(("shell", "input", "keyevent", "4"), d.calls)

    def test_waits_while_only_annuler_shows(self):
        title = node(nfc.DELETE_NOTE_TITLE.format(title=self.TITLE), cls=TEXT_VIEW)
        cancel = node("Annuler", cls=BUTTON, bounds="[10,300][210,350]")
        screens = [
            dump(title, cancel),
            dump(title, node(nfc.DELETE_PLAIN, cls=BUTTON, bounds="[10,100][210,150]"), cancel),
        ]
        d = RecordingDevice()
        d.dump = lambda retries=3: parse_dump(screens.pop(0) if len(screens) > 1 else screens[0])
        with mock.patch.object(nfc.time, "sleep", lambda s: None):
            self.assertEqual(nfc.confirm_note_delete(d, self.TITLE), "Supprimer")
        self.assertEqual(self.taps(d), [("shell", "input", "tap", "110", "125")])


class CleanupTest(unittest.TestCase):
    """What a check created is deleted, or named in a MANUAL line, from the tap that creates it."""

    def ctx(self):
        return Context("nfc_test", RecordingDevice(), {"_path": ""})

    def test_template_unconfirmed_after_ok_is_still_deleted(self):
        ctx, deleted = self.ctx(), []

        def unseen(d, name):
            raise UiTimeout("saved line unseen")

        with (
            mock.patch.object(nfc_ui, "template_name", lambda: "uia-nfc-20260102-100000"),
            mock.patch.object(nfc, "open_text_editor", lambda d, text, home=None: None),
            mock.patch.object(nfc, "save_template", lambda d, name: None),
            mock.patch.object(nfc, "template_saved", unseen),
            mock.patch.object(nfc, "delete_template", lambda d, name: deleted.append(name)),
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaises(UiTimeout),
        ):
            nfc_ui.check_template_restart(ctx)
        self.assertEqual(deleted, ["uia-nfc-20260102-100000"])

    def test_template_never_prompted_deletes_nothing(self):
        ctx, deleted = self.ctx(), []

        def off(d, name):
            raise nfc_ui.ScenarioSkipped("templates off")

        with (
            mock.patch.object(nfc, "open_text_editor", lambda d, text, home=None: None),
            mock.patch.object(nfc, "save_template", off),
            mock.patch.object(nfc, "delete_template", lambda d, name: deleted.append(name)),
            self.assertRaises(nfc_ui.ScenarioSkipped),
        ):
            nfc_ui.check_template_restart(ctx)
        self.assertEqual(deleted, [])

    def test_picker_closes_by_its_toggle_not_its_last_button(self):
        d, tapped = RecordingDevice(), []
        d.wait_gone = lambda timeout=15, **criteria: None
        with (
            mock.patch.object(nfc_ui.app, "tap_in_view", lambda d, **criteria: tapped.append(criteria)),
            mock.patch.object(nfc, "tap_found", mock.Mock(side_effect=AssertionError("Annuler tapped"))),
        ):
            nfc_ui.close_picker(d)
        self.assertEqual(tapped, [{"text": nfc.RECORD_APPEND}])

    def test_new_note_unconfirmed_is_still_deleted(self):
        ctx, deleted = self.ctx(), []

        def unseen(timeout=15, **criteria):
            raise UiTimeout("imported line unseen")

        ctx.device.wait_for = unseen
        ctx.device.dump = lambda retries=3: []
        run_ = nfc_card.CardRun(ctx)
        with (
            mock.patch.object(nfc_card.app, "tap_in_view", lambda d, **criteria: None),
            mock.patch.object(nfc, "delete_own_note", lambda ctx, title: deleted.append(title)),
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaises(UiTimeout),
        ):
            run_.note()
        self.assertEqual(deleted, [run_.text])


class NeverDestructiveTest(unittest.TestCase):
    def test_no_lock_erase_or_clear(self):
        forbidden = ("Verrouiller", "Effacer une carte", "Vider", "armLock", "armErase", "pm clear", "uninstall")
        for path in (ROOT / "scenarios" / "nfc_ui.py", ROOT / "scenarios" / "nfc_card.py", ROOT / "uia" / "nfc.py"):
            source = path.read_text(encoding="utf-8")
            for word in forbidden:
                self.assertNotIn(word, source, f"{path.name} names {word!r}")


if __name__ == "__main__":
    unittest.main()
