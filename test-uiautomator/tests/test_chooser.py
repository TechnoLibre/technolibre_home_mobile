"""Offline tests of nfc_card's requests to the person and of Android's app chooser: no phone, no adb.

FakeStdin plays the runner's input: a terminal or not, a line or an end
of file. The chooser dumps are shaped like Android's (package "android"
before Android 14, IntentResolver after); the app names in them are
invented.
"""

from __future__ import annotations

import contextlib
import io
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

from test_bench_setup import FIXTURES, RecordingDevice, dump, node  # noqa: E402
from test_go_home import BACK, SCREENS, PhoneApp, no_wait  # noqa: E402

from scenarios import nfc_card  # noqa: E402
from uia import android, app, console, lang, nfc  # noqa: E402
from uia.device import KEYCODE_BACK, ON_DUMP_ROUNDS, Device  # noqa: E402
from uia.errors import UiError, UiTimeout  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402
from uia.runner import FAIL, PASS, SKIP, Context  # noqa: E402

BACK_KEY = ("shell", "input", "keyevent", str(KEYCODE_BACK))
WARNING_FR = "⚠ Android a proposé un choix d'app : une carte était trop près du téléphone ; éloignez-la."


def chooser(title: str, once: str, always: str, other: str, pkg: str = "android") -> str:
    """A dump of Android's app chooser: its title, its two buttons, another app below."""
    return dump(
        node(rid="android:id/content", cls="android.widget.FrameLayout", pkg=pkg, bounds="[0,0][1440,2712]"),
        node(title, rid="android:id/title", cls="android.widget.TextView", pkg=pkg, bounds="[224,1844][1356,1920]"),
        node(once, rid="android:id/button_once", cls="android.widget.Button", pkg=pkg, bounds="[700,2068][1098,2257]"),
        node(
            always,
            rid="android:id/button_always",
            cls="android.widget.Button",
            pkg=pkg,
            bounds="[1098,2068][1377,2257]",
        ),
        node(other, cls="android.widget.TextView", pkg=pkg, bounds="[0,2289][1440,2512]"),
        node("Carnet inventé", rid="android:id/text1", cls="android.widget.TextView", pkg=pkg),
    )


CHOOSER_FR = chooser("Continuer avec ERPLibre", "Une seule fois", "Toujours", "Utiliser une application différente")
CHOOSER_EN = chooser("Open with ERPLibre", "Just once", "Always", "Use a different app")
# Android 14 and later: the IntentResolver module, recognized by its buttons alone
CHOOSER_RESOLVER = dump(
    node(
        "",
        rid="com.android.intentresolver:id/button_once",
        cls="android.widget.Button",
        pkg="com.android.intentresolver",
    )
)


class FakeStdin(io.StringIO):
    """The runner's input: text to read, a terminal when tty; each readline is recorded in events."""

    def __init__(self, text: str = "\n", tty: bool = True, events: list[str] | None = None):
        super().__init__(text)
        self.tty = tty
        self.events = events if events is not None else []

    def isatty(self) -> bool:
        return self.tty

    def readline(self, *args) -> str:
        self.events.append("enter")
        return super().readline(*args)


class Recorder(RecordingDevice):
    """A RecordingDevice whose reads are the given XML texts, in turn, then the last one; reports are recorded.

    It reads the screen below Device.dump (read_screen), so a chooser
    watch (Device.on_dump) sees every read.
    """

    def __init__(self, *dumps: str):
        super().__init__()
        self.dumps = list(dumps) or [dump()]
        self.reported: list[str] = []
        self.report = self.reported.append

    def read_screen(self, retries=3):
        xml = self.dumps.pop(0) if len(self.dumps) > 1 else self.dumps[0]
        self.last_xml = xml
        return parse_dump(xml)


class WaitEnterTest(unittest.TestCase):
    def test_a_line_on_a_terminal_is_the_enter(self):
        self.assertEqual(console.wait_enter(FakeStdin("\n")), console.ENTER)

    def test_end_of_file_is_closed(self):
        self.assertEqual(console.wait_enter(FakeStdin("")), console.CLOSED)

    def test_no_terminal_is_not_read(self):
        stdin = FakeStdin("\n", tty=False)
        self.assertEqual(console.wait_enter(stdin), console.NOT_TTY)
        self.assertEqual(stdin.events, [])

    def test_closed_or_missing_stream(self):
        stdin = FakeStdin()
        stdin.close()
        self.assertEqual(console.wait_enter(stdin), console.CLOSED)
        with mock.patch.object(sys, "stdin", None):
            self.assertEqual(console.wait_enter(), console.CLOSED)

    def test_context_reads_its_stdin(self):
        ctx = Context("nfc_card", RecordingDevice(), {"_path": ""})
        ctx.stdin = FakeStdin("\n")
        self.assertEqual(ctx.wait_enter(), console.ENTER)

    def test_box_puts_each_line_of_the_detail_in_the_frame(self):
        lines = console.box("a", "b\nc", icon=nfc_card.REMOVE)
        self.assertEqual(lines[1:4], ["║ ✋ A", "║ b", "║ c"])


class PrepareTest(unittest.TestCase):
    def setUp(self):
        lang.set_lang("fr")
        self.addCleanup(lang.reset)

    def prepare(self, stdin: FakeStdin) -> tuple[RecordingDevice, str, BaseException | None]:
        d = RecordingDevice()
        ctx = Context("nfc_card", d, {"_path": ""})
        ctx.stdin = stdin
        out = io.StringIO()
        error = None
        with contextlib.redirect_stdout(out):
            try:
                nfc_card.CardRun(ctx).prepare()
            except UiError as exc:
                error = exc
        return d, out.getvalue(), error

    def test_enter_proceeds_without_touching_the_phone(self):
        stdin = FakeStdin("\n")
        d, out, error = self.prepare(stdin)
        self.assertIsNone(error)
        self.assertEqual(stdin.events, ["enter"])
        self.assertEqual(d.calls, [])
        lines = out.split("\n")
        self.assertEqual(lines[2].strip(), "║ ✋ RETIREZ LA CARTE DU TÉLÉPHONE")
        self.assertIn("jusqu'à la consigne « Posez la carte ».", lines[4])
        self.assertEqual(lines[5].strip(), "║ Appuyez sur Entrée une fois la carte retirée.")
        self.assertFalse(any("Attente" in line for line in lines))
        self.assertIn("⏎ Entrée reçue, le test continue…", out)
        self.assertLess(out.index("⏎ Entrée reçue"), out.index("✅ carte éloignée du téléphone"))

    def test_end_of_file_fails_at_once_saying_a_person_is_needed(self):
        _, _, error = self.prepare(FakeStdin(""))
        self.assertIsInstance(error, UiError)
        self.assertIn("l'entrée standard est fermée", str(error))
        self.assertIn("attend une personne au terminal", str(error))

    def test_no_terminal_fails_at_once_without_reading(self):
        stdin = FakeStdin("\n", tty=False)
        _, out, error = self.prepare(stdin)
        self.assertEqual(stdin.events, [])
        self.assertIn("l'entrée standard n'est pas un terminal", str(error))
        self.assertNotIn("✅", out)

    def test_in_english(self):
        lang.set_lang("en")
        _, out, error = self.prepare(FakeStdin("", tty=False))
        self.assertIn("║ ✋ TAKE THE CARD OFF THE PHONE", out)
        self.assertIn("║ Press Enter once the card is off.", out)
        self.assertIn("standard input is not a terminal: this semi-automatic scenario waits for a person", str(error))


class RunOrderTest(unittest.TestCase):
    """nfc_card.run: the force-stop of ecrire_carte comes after the Enter, never without it."""

    def run_card(self, stdin: FakeStdin, events: list[str]) -> tuple[dict[str, str], str]:
        d = RecordingDevice()

        def force_stop():
            events.append("force_stop")
            raise UiError("invented stop")

        d.force_stop = force_stop
        ctx = Context("nfc_card", d, {"_path": "", "UIA_NFC_CARD": "1"})
        ctx.stdin = stdin
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            nfc_card.run(ctx)
        return {r.name: r.status for r in ctx.results}, out.getvalue()

    def test_force_stop_after_the_enter(self):
        events: list[str] = []
        status, out = self.run_card(FakeStdin("\n", events=events), events)
        self.assertEqual(events, ["enter", "force_stop"])
        self.assertEqual(status["preparer_carte"], PASS)
        self.assertEqual(status["ecrire_carte"], FAIL)
        self.assertLess(out.index("RETIREZ LA CARTE DU TÉLÉPHONE"), out.index("▸ ecrire_carte"))

    def test_no_terminal_never_stops_the_app(self):
        events: list[str] = []
        status, out = self.run_card(FakeStdin("\n", tty=False, events=events), events)
        self.assertEqual(events, [])
        self.assertEqual(
            status,
            {"preparer_carte": FAIL, "ecrire_carte": SKIP, "carte_recue": SKIP, "note_de_la_carte": SKIP},
        )
        self.assertIn("preparer_carte n'a pas réussi", out)


CARD_TEXT = "UIA NFC 20260102-100000"


class CardPhone(RecordingDevice):
    """A phone through the steps of nfc_card: arm() shows the card written, chat.home() the card received.

    The approach screens and the received notice are the dumps of
    tests/fixtures (the app's own screens); a tap on the overlay's
    « Terminé » or « Retour » closes it onto the write editor.

    events records, in order, what reached the phone and the person: the
    boxes (icon and instruction), the Enter read, the app stopped, the app
    brought to its home screen, the write armed, the app sent home, the
    taps by the label tapped.
    """

    SCREENS = {
        "home": dump(node(rid=app.HOME_ID)),
        "written": (FIXTURES / "nfc_approach_written.xml").read_text(encoding="utf-8"),
        "failed": (FIXTURES / "nfc_approach_failed.xml").read_text(encoding="utf-8"),
        "received": dump(node(nfc.RECEIVED_HEADING), node(CARD_TEXT)),
        "notice": (FIXTURES / "nfc_received_notice.xml").read_text(encoding="utf-8"),
        "editor": dump(node(nfc.SUBMIT, cls="android.widget.Button")),
    }

    def __init__(self, events: list[str]):
        super().__init__()
        self.events = events
        self.screen = "home"

    def force_stop(self):
        self.events.append("force_stop")

    def screen_size(self):
        return 1440, 2712

    def dump(self, retries=3):
        return parse_dump(self.SCREENS[self.screen])

    def tap(self, target):
        self.events.append(f"tap:{target.label}")
        super().tap(target)
        if target.label in (nfc.APPROACH_DONE, nfc.APPROACH_BACK):
            self.screen = "editor"


def card_run(
    stdin_text: str, written: str = "written", received: str = "received"
) -> tuple[list[str], dict[str, str], str]:
    """nfc_card.run on a CardPhone, with the person's input stdin_text; returns events, statuses, output.

    written is the approach screen the armed write shows, received the
    screen the app shows once sent home (CardPhone.SCREENS keys).
    """
    events: list[str] = []
    d = CardPhone(events)
    ctx = Context("nfc_card", d, {"_path": "", "UIA_NFC_CARD": "1"})
    ctx.stdin = FakeStdin(stdin_text, events=events)
    ask = ctx.ask

    def recorded_ask(instruction, detail="", icon=console.CARD):
        events.append(f"box:{icon} {instruction}")
        ask(instruction, detail, icon)

    ctx.ask = recorded_ask

    def arm(d):
        events.append("arm")
        d.screen = written

    def home(d):
        events.append("home")
        d.screen = received

    out = io.StringIO()
    with (
        mock.patch.object(nfc_card, "card_text", lambda: CARD_TEXT),
        mock.patch.object(nfc_card.app, "reset_to_home", lambda d, timeout=30: events.append("reset_to_home") or []),
        mock.patch.object(nfc, "open_text_editor", lambda d, text, home=None: events.append("editor")),
        mock.patch.object(nfc, "tick_open_app", lambda d: None),
        mock.patch.object(nfc, "arm", arm),
        mock.patch.object(nfc_card.chat, "home", home),
        mock.patch.object(nfc_card.CardRun, "note", lambda self: events.append("note")),
        no_wait(),
        contextlib.redirect_stdout(out),
    ):
        nfc_card.run(ctx)
    return events, {r.name: r.status for r in ctx.results}, out.getvalue()


REMOVE_BOX = "box:✋ Retirez la carte du téléphone"
PUT_BOX = "box:👉 🪪 Posez la carte au dos du téléphone"
PUT_AGAIN_BOX = "box:👉 🪪 Posez la carte de nouveau au dos du téléphone"
DONE_BOX = "box:✋ Retirez la carte : vous n'en avez plus besoin"


class CardSequenceTest(unittest.TestCase):
    """The person is told when to lay the card on the phone and when to take it off, in step order."""

    def setUp(self):
        lang.set_lang("fr")
        self.addCleanup(lang.reset)

    def test_success_puts_and_removes_the_card_in_turn(self):
        events, status, out = card_run("\n\n")
        self.assertEqual(status, dict.fromkeys(nfc_card.CHECKS, PASS))
        self.assertEqual(
            events,
            [
                REMOVE_BOX,  # step 0
                "enter",
                "force_stop",  # step a
                "reset_to_home",
                "editor",
                "arm",
                PUT_BOX,
                REMOVE_BOX,
                "enter",
                f"tap:{nfc.APPROACH_DONE}",
                "reset_to_home",  # step b: the write wizard would answer the card with a notice
                "home",
                PUT_AGAIN_BOX,
                DONE_BOX,
                "note",  # step c
            ],
        )
        written = out.index("✅ Carte écrite et vérifiée : « UIA NFC 20260102-100000 »")
        self.assertLess(out.index("POSEZ LA CARTE AU DOS DU TÉLÉPHONE"), written)
        self.assertLess(written, out.index("║ Appuyez sur Entrée une fois la carte retirée.", written))
        self.assertLess(out.index("▸ ecrire_carte"), out.index("║ ✋ RETIREZ LA CARTE DU TÉLÉPHONE", written))
        self.assertLess(out.index("║ ✋ RETIREZ LA CARTE DU TÉLÉPHONE", written), out.index("✅ [OK] ecrire_carte"))
        self.assertIn("║ ERPLibre doit s'ouvrir sur « Carte reçue ».", out)
        self.assertEqual(out.count("Attente : 60 s, sans touche à presser."), 2)
        self.assertNotIn("Retirez la carte du téléphone.", out)  # the failure line

    def test_enter_after_the_write_fails_fast_without_a_line(self):
        events, status, out = card_run("\n")
        self.assertEqual(events[-3:], [PUT_BOX, REMOVE_BOX, "enter"])
        self.assertEqual(
            status,
            {"preparer_carte": PASS, "ecrire_carte": FAIL, "carte_recue": SKIP, "note_de_la_carte": SKIP},
        )
        self.assertIn("l'entrée standard est fermée : ce scénario semi-automatique attend une personne", out)
        self.assertNotIn(f"tap:{nfc.APPROACH_DONE}", events)

    def test_failed_write_leaves_by_back_and_says_to_remove_the_card(self):
        events, status, out = card_run("\n\n", written="failed")
        self.assertEqual(events[-3:], ["arm", PUT_BOX, f"tap:{nfc.APPROACH_BACK}"])
        self.assertEqual(status["ecrire_carte"], FAIL)
        self.assertIn("« Cette carte est en lecture seule. Cette carte est verrouillée : prenez-en une autre. »", out)
        self.assertLess(out.index("    ✋ Retirez la carte du téléphone.\n"), out.index("❌ [ÉCHEC] ecrire_carte"))

    def test_received_notice_fails_at_once_and_says_to_remove_the_card(self):
        events, status, out = card_run("\n\n", received="notice")
        # The notice is closed by its cross once read: the person has nothing to tap
        self.assertEqual(events[-4:], ["reset_to_home", "home", PUT_AGAIN_BOX, f"tap:{nfc.RECEIVED_NOTICE_CLOSE}"])
        self.assertEqual(
            status,
            {"preparer_carte": PASS, "ecrire_carte": PASS, "carte_recue": FAIL, "note_de_la_carte": SKIP},
        )
        self.assertIn(
            "étape b : l'app montre l'avis « Contenu NFC reçu, non vérifié. » au lieu de « Carte reçue » : "
            "elle n'ouvre une carte d'elle-même que depuis l'accueil, les Réglages NFC ou /nfc/…",
            out,
        )
        self.assertNotIn("rien en 60 s", out)
        self.assertLess(out.index("    ✋ Retirez la carte du téléphone.\n"), out.index("❌ [ÉCHEC] carte_recue"))

    def test_failure_before_the_card_is_asked_still_says_to_remove_it(self):
        events: list[str] = []
        d = CardPhone(events)
        ctx = Context("nfc_card", d, {"_path": ""})

        def unreachable(d, text, home=None):
            raise UiError("pas atteignable : Texte")

        out = io.StringIO()
        with (
            mock.patch.object(nfc_card.app, "reset_to_home", lambda d, timeout=30: None),
            mock.patch.object(nfc, "open_text_editor", unreachable),
            no_wait(),
            contextlib.redirect_stdout(out),
            self.assertRaisesRegex(UiError, "pas atteignable"),
        ):
            nfc_card.CardRun(ctx).write()
        self.assertEqual(out.getvalue(), "    ✋ Retirez la carte du téléphone.\n")

    def test_in_english(self):
        lang.set_lang("en")
        _, _, out = card_run("\n\n")
        for line in (
            "║ ✋ TAKE THE CARD OFF THE PHONE",
            "║ 👉 🪪 LAY THE CARD ON THE BACK OF THE PHONE",
            "║ Press Enter once the card is off.",
            "║ 👉 🪪 LAY THE CARD AGAIN ON THE BACK OF THE PHONE",
            "║ ✋ TAKE THE CARD OFF: IT IS NO LONGER NEEDED",
            "✅ Card written and verified: « UIA NFC 20260102-100000 »",
        ):
            self.assertIn(line, out)


class IsAppChooserTest(unittest.TestCase):
    def test_french_english_and_intent_resolver(self):
        for xml in (CHOOSER_FR, CHOOSER_EN, CHOOSER_RESOLVER):
            self.assertTrue(android.is_app_chooser(parse_dump(xml)))

    def test_title_alone_or_a_button_alone(self):
        for title in ("Ouvrir avec Carnet inventé", "Complete action using Carnet inventé"):
            self.assertTrue(android.is_app_chooser(parse_dump(dump(node(title, pkg="android")))))
        self.assertTrue(
            android.is_app_chooser(parse_dump(dump(node("Always", pkg="com.google.android.intentresolver"))))
        )

    def test_other_system_dialogs_and_the_app_are_not_it(self):
        dialog = dump(
            node("Une fenêtre du système", rid="android:id/alertTitle", pkg="android"),
            node("OK", rid="android:id/button1", cls="android.widget.Button", pkg="android"),
        )
        self.assertFalse(android.is_app_chooser(parse_dump(dialog)))
        own = dump(node("Toujours"), node("Continuer avec ERPLibre"))  # the app's own package
        self.assertFalse(android.is_app_chooser(parse_dump(own)))
        self.assertFalse(android.is_app_chooser([]))


class DismissTest(unittest.TestCase):
    def setUp(self):
        lang.set_lang("fr")
        self.addCleanup(lang.reset)

    def test_back_only_never_a_choice(self):
        for xml in (CHOOSER_FR, CHOOSER_EN, CHOOSER_RESOLVER):
            d = Recorder(xml)
            with no_wait():
                self.assertTrue(android.dismiss_app_chooser(d))
            self.assertEqual(d.calls, [BACK_KEY])
            self.assertEqual(d.reported, [WARNING_FR])

    def test_warning_in_english(self):
        lang.set_lang("en")
        d = Recorder(CHOOSER_EN)
        with no_wait():
            android.dismiss_app_chooser(d)
        self.assertEqual(
            d.reported, ["⚠ Android offered a choice of app: a card was too close to the phone; take it away."]
        )

    def test_no_chooser_touches_nothing(self):
        d = Recorder(dump(node("Accueil")))
        self.assertFalse(android.dismiss_app_chooser(d))
        self.assertEqual((d.calls, d.reported), ([], []))

    def test_three_dismissals_then_a_clear_failure(self):
        d = Recorder(CHOOSER_FR)
        with no_wait(), android.dismissals(d, android.MAX_DISMISSALS):
            for _ in range(3):
                self.assertTrue(android.dismiss_app_chooser(d))
            with self.assertRaises(UiError) as caught:
                android.dismiss_app_chooser(d)
        self.assertEqual(d.calls, [BACK_KEY] * 3)
        self.assertIn("une carte NFC reste près du téléphone", str(caught.exception))
        self.assertIsNone(d.chooser_dismissals_left)

    def test_an_inner_bound_counts_against_the_enclosing_one(self):
        d = Recorder(CHOOSER_FR)
        with no_wait(), android.dismissals(d, 3):
            with android.dismissals(d, 2):
                android.dismiss_app_chooser(d)
                android.dismiss_app_chooser(d)
            self.assertEqual(d.chooser_dismissals_left, 1)
            with android.dismissals(d, 3):
                android.dismiss_app_chooser(d)
                with self.assertRaises(UiError):
                    android.dismiss_app_chooser(d)
        self.assertEqual(d.calls, [BACK_KEY] * 3)


class ResetToHomeTest(unittest.TestCase):
    """Every scenario's start (app.reset_to_home) gets past a chooser by back."""

    def test_chooser_is_backed_out_of_not_answered_by_launch(self):
        d = PhoneApp("chooser")
        with (
            mock.patch.dict(SCREENS, chooser=CHOOSER_FR),
            mock.patch.dict(BACK, chooser="home"),
            no_wait(),
            contextlib.redirect_stdout(io.StringIO()) as out,
        ):
            app.reset_to_home(d)
        self.assertEqual(d.events, ["launch", "back:chooser"])
        self.assertEqual(d.screen, "home")
        self.assertIn(WARNING_FR, out.getvalue())
        self.assertFalse([c for c in d.commands if c[1:3] == ("input", "tap")])
        self.assertIsNone(d.chooser_dismissals_left)

    def test_chooser_that_keeps_coming_back_fails_after_three(self):
        d = PhoneApp("chooser")
        with (
            mock.patch.dict(SCREENS, chooser=CHOOSER_FR),
            mock.patch.dict(BACK, chooser="chooser"),
            no_wait(),
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaises(UiError) as caught,
        ):
            app.reset_to_home(d, timeout=60)
        self.assertNotIsInstance(caught.exception, UiTimeout)
        self.assertEqual(d.events, ["launch"] + ["back:chooser"] * 3)
        self.assertIn("revient sans cesse", str(caught.exception))


class CardStepsTest(unittest.TestCase):
    """The steps of nfc_card get past a chooser: after the clean start, while a card is waited for."""

    def setUp(self):
        lang.set_lang("fr")
        self.addCleanup(lang.reset)

    def test_received_dismisses_a_chooser_then_reads_the_card(self):
        d = Recorder()
        ctx = Context("nfc_card", d, {"_path": ""})
        run_ = nfc_card.CardRun(ctx)
        d.dumps = [CHOOSER_FR, dump(node(nfc.RECEIVED_HEADING), node(run_.text))]
        with (
            mock.patch.object(nfc_card.app, "reset_to_home", lambda d: []),
            mock.patch.object(nfc_card.chat, "home", lambda d: None),
            no_wait(),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            run_.received()
        self.assertEqual(d.calls, [BACK_KEY])
        self.assertEqual(d.reported, [WARNING_FR])
        self.assertIsNone(d.chooser_dismissals_left)

    def test_write_dismisses_a_chooser_after_the_clean_start(self):
        # The navigation's first read meets the chooser: it is backed out of, and the helper reads the screen under it.
        d = Recorder(CHOOSER_FR, dump(node(rid=app.HOME_ID)))
        ctx = Context("nfc_card", d, {"_path": ""})
        seen = []

        def stop(d, text, home=None):
            seen.append([n.resource_id for n in d.dump()])
            raise UiError("invented stop")

        with (
            mock.patch.object(nfc_card.app, "reset_to_home", lambda d, timeout=30: None),
            mock.patch.object(nfc, "open_text_editor", stop),
            no_wait(),
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaisesRegex(UiError, "invented stop"),
        ):
            nfc_card.CardRun(ctx).write()
        self.assertEqual(d.calls[-1], BACK_KEY)
        self.assertEqual(d.reported, [WARNING_FR])
        self.assertEqual(seen, [[app.HOME_ID]])
        self.assertIsNone(d.on_dump)  # the watch ends with the step
        self.assertIsNone(d.chooser_dismissals_left)

    def test_a_step_stops_after_three_dismissals(self):
        d = Recorder(CHOOSER_FR)
        ctx = Context("nfc_card", d, {"_path": ""})
        with (
            mock.patch.object(nfc_card.app, "reset_to_home", lambda d: []),
            mock.patch.object(nfc_card.chat, "home", lambda d: None),
            no_wait(),
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaises(UiError) as caught,
        ):
            nfc_card.CardRun(ctx).received()
        self.assertEqual(d.calls, [BACK_KEY] * 3)
        self.assertIn("revient sans cesse", str(caught.exception))


class Navigator(Recorder):
    """A Recorder of the dumped phone's size, so the helpers that swipe or bound their taps can run; reads counts its reads."""

    reads = 0

    def screen_size(self):
        return 1440, 2712

    def read_screen(self, retries=3):
        self.reads += 1
        return super().read_screen(retries)

    def gestures(self):
        return [c for c in self.calls if c[1:3] in (("input", "tap"), ("input", "swipe"))]


class TabPhone(Navigator):
    """A phone that shows before until taps_needed taps reached it, then after: a page that ignores its first taps."""

    def __init__(self, before: str, after: str, taps_needed: int):
        super().__init__(before)
        self.after = after
        self.taps_needed = taps_needed

    def read_screen(self, retries=3):
        if len(self.gestures()) >= self.taps_needed:
            self.dumps = [self.after]
        return super().read_screen(retries)


# Step 2 of the wizard: the « Ouvrir ERPLibre au toucher » box above the write button; then the same, ticked.
EDITOR_STEP2 = dump(
    node(cls="android.widget.CheckBox", bounds="[56,1500][130,1580]"),
    node(nfc.SUBMIT, cls="android.widget.Button", bounds="[56,2026][1386,2212]"),
)
EDITOR_TICKED = dump(node(nfc.OPEN_APP_HINT), node(nfc.SUBMIT, cls="android.widget.Button"))
RECEIVED_SCREEN = dump(
    node(nfc.RECEIVED_HEADING),
    node(nfc.RECORD_NEW_NOTE, cls="android.widget.Button", bounds="[56,1200][700,1300]"),
)


class WatchChooserTest(unittest.TestCase):
    """No read of nfc_card's steps looks only for the chooser: every read of the step does (watch_chooser)."""

    def setUp(self):
        lang.set_lang("fr")
        self.addCleanup(lang.reset)

    def test_a_read_dismisses_the_chooser_and_returns_the_screen_under_it(self):
        d = Recorder(CHOOSER_FR, dump(node(rid=app.HOME_ID)))
        with no_wait(), android.watch_chooser(d):
            nodes = d.dump()
        self.assertEqual([n.resource_id for n in nodes], [app.HOME_ID])
        self.assertEqual(d.calls, [BACK_KEY])
        self.assertEqual(d.reported, [WARNING_FR])
        self.assertIsNone(d.on_dump)
        self.assertIsNone(d.chooser_dismissals_left)

    def test_outside_the_watch_a_read_touches_nothing(self):
        d = Recorder(CHOOSER_FR)
        self.assertTrue(android.is_app_chooser(d.dump()))
        self.assertEqual((d.calls, d.reported), ([], []))

    def test_a_chooser_that_stays_fails_the_read_after_three_backs(self):
        d = Recorder(CHOOSER_FR)
        with no_wait(), android.watch_chooser(d), self.assertRaises(UiError) as caught:
            d.dump()
        self.assertEqual(d.calls, [BACK_KEY] * android.MAX_DISMISSALS)
        self.assertIn("revient sans cesse", str(caught.exception))
        self.assertIsNone(d.on_dump)

    def test_the_failure_capture_keeps_the_chooser_on_screen(self):
        d = Recorder(CHOOSER_FR)
        d.screenshot = lambda path: path
        d.out_dir = Path(self.enterContext(tempfile.TemporaryDirectory()))
        with no_wait(), android.watch_chooser(d):
            written = Device.save_failure(d, "x")  # RecordingDevice's own saves nothing
        self.assertEqual(d.calls, [])
        self.assertIn("Continuer avec ERPLibre", written[1].read_text(encoding="utf-8"))

    def test_tick_open_app_gets_past_a_chooser_on_its_first_read(self):
        d = Navigator(CHOOSER_FR, EDITOR_STEP2, EDITOR_TICKED)
        with no_wait(), android.watch_chooser(d):
            nfc.tick_open_app(d)
        self.assertEqual(d.calls[0], BACK_KEY)
        self.assertEqual(d.gestures(), [("shell", "input", "tap", "93", "1540")])  # the box, after the back
        self.assertEqual(d.reported, [WARNING_FR])

    def test_tick_open_app_taps_the_box_again_when_the_hint_does_not_follow(self):
        d = TabPhone(EDITOR_STEP2, EDITOR_TICKED, taps_needed=2)
        with no_wait():
            nfc.tick_open_app(d)
        self.assertEqual(d.gestures(), [("shell", "input", "tap", "93", "1540")] * 2)

    def test_tick_open_app_does_not_untick_a_box_whose_hint_came_late(self):
        d = Navigator(EDITOR_STEP2, EDITOR_TICKED)
        # The first wait gives up on the hint before reading it; the fresh dump after shows it
        waits = mock.Mock(side_effect=[UiTimeout("invented"), None])
        with no_wait(), mock.patch.object(nfc, "_wait_until", waits):
            nfc.tick_open_app(d)
        self.assertEqual(waits.call_count, 2)
        self.assertEqual(d.gestures(), [("shell", "input", "tap", "93", "1540")])  # the hint showed before a 2nd tap

    def test_tick_open_app_fails_when_the_box_never_ticks(self):
        d = Navigator(EDITOR_STEP2)
        with no_wait(), self.assertRaisesRegex(UiError, "ne se coche pas"):
            nfc.tick_open_app(d)
        self.assertEqual(len(d.gestures()), 2)

    def test_on_dump_never_returns_a_read_it_has_not_seen(self):
        d = Recorder(CHOOSER_FR)
        with no_wait(), android.watch_chooser(d, 10), self.assertRaisesRegex(UiError, "reste couvert"):
            d.dump()
        self.assertEqual(d.calls, [BACK_KEY] * (ON_DUMP_ROUNDS + 1))

    def test_on_dump_rounds_return_the_first_read_left_alone(self):
        under = dump(node(rid=app.HOME_ID))
        d = Recorder(*[CHOOSER_FR] * ON_DUMP_ROUNDS, under)
        with no_wait(), android.watch_chooser(d, 10):
            nodes = d.dump()
        self.assertEqual([n.resource_id for n in nodes], [app.HOME_ID])
        self.assertEqual(d.calls, [BACK_KEY] * ON_DUMP_ROUNDS)

    def test_note_step_gets_past_a_chooser_before_its_first_tap(self):
        d = Navigator(CHOOSER_FR, RECEIVED_SCREEN)
        ctx = Context("nfc_card", d, {"_path": ""})
        with (
            mock.patch.object(nfc, "delete_own_note", lambda ctx, title: None),
            no_wait(),
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaises(UiTimeout),  # the note's confirmation never shows on this fake
        ):
            nfc_card.CardRun(ctx).note()
        self.assertEqual(d.calls[0], BACK_KEY)
        self.assertEqual(d.gestures(), [("shell", "input", "tap", "378", "1250")])  # « Nouvelle note »
        self.assertEqual(d.reported, [WARNING_FR])
        self.assertIsNone(d.on_dump)


class FlowPhone(RecordingDevice):
    """The app from its home screen to step 2 of the Texte writer, screen by screen, a tap moving it on.

    Its reads go through Device.dump (read_screen is the fake), so a
    chooser watch sees each. A tap lands on the node of the shown screen
    under the point; NEXT gives the screen it opens. chooser_on names the
    label whose tap brings Android's app chooser in front, until back.
    events records, in order, each read (by screen), tap (by label),
    back and text typed.
    """

    TAB = node(app.NAV_OPTIONS, cls="android.widget.TextView", bounds="[1050,2500][1260,2600]")
    SCREENS = {
        "home": dump(node(rid=app.HOME_ID), TAB),
        "options": dump(node(rid=app.OPTIONS_ID), node(desc=nfc.OPTIONS_NFC, bounds="[0,600][1440,700]"), TAB),
        "tool": dump(
            node(desc=nfc.SETTINGS_LINK, bounds="[1300,100][1400,200]"),
            node(nfc.PANEL_READ, bounds="[0,300][700,400]"),
            node(nfc.PANEL_WRITE, bounds="[700,300][1440,400]"),
        ),
        "question": dump(
            node(nfc.WIZARD_QUESTION, bounds="[0,300][1440,400]"),
            node(f"{nfc.WRITER_TEXT} Texte brut", cls="android.widget.Button", bounds="[0,500][1440,700]"),
            node(nfc.CONTINUE, cls="android.widget.Button", bounds="[0,2300][1440,2400]"),
        ),
        "step2": dump(
            node(cls="android.widget.EditText", bounds="[56,500][1386,900]"),
            node(cls="android.widget.CheckBox", bounds="[56,1500][130,1580]"),
            node(nfc.SUBMIT, cls="android.widget.Button", bounds="[56,2026][1386,2212]"),
        ),
        "ticked": EDITOR_TICKED,
    }
    NEXT = {
        app.NAV_OPTIONS: "options",
        nfc.OPTIONS_NFC: "tool",
        nfc.PANEL_WRITE: "question",
        nfc.CONTINUE: "step2",
        "CheckBox": "ticked",
    }

    def __init__(self, chooser_on: str):
        super().__init__()
        self.screen = "home"
        self.chooser_on = chooser_on
        self.chooser = False
        self.events: list[str] = []
        self.reported: list[str] = []
        self.report = self.reported.append

    def screen_size(self):
        return 1440, 2712

    def read_screen(self, retries=3):
        name = "chooser" if self.chooser else self.screen
        self.events.append(f"read:{name}")
        self.last_xml = CHOOSER_FR if self.chooser else self.SCREENS[self.screen]
        return parse_dump(self.last_xml)

    def adb(self, *args, timeout=30, check=True):
        if args == BACK_KEY:
            self.events.append("back")
            self.chooser = False
        elif args[1:3] == ("input", "tap"):
            x, y = int(args[3]), int(args[4])
            shown = parse_dump(self.SCREENS[self.screen])
            hit = [n for n in shown if n.bounds[0] <= x < n.bounds[2] and n.bounds[1] <= y < n.bounds[3]]
            label = hit[-1].label or hit[-1].class_name.rsplit(".", 1)[-1]
            self.events.append(f"tap:{label}")
            self.screen = self.NEXT.get(label, self.screen)
            self.chooser = label == self.chooser_on
        return super().adb(*args, timeout=timeout, check=check)

    def type_checked(self, text, field, **kwargs):
        self.events.append(f"type:{text}")


class StepFlowTest(unittest.TestCase):
    """Step a's real chain, reset_to_home to the ticked box: a chooser in the middle is backed out of before any tap."""

    def setUp(self):
        lang.set_lang("fr")
        self.addCleanup(lang.reset)

    def run_flow(self, chooser_on: str) -> FlowPhone:
        d = FlowPhone(chooser_on)
        with no_wait(), d.recoveries(1), android.watch_chooser(d, android.MAX_DISMISSALS):
            home = app.reset_to_home(d, timeout=60)
            nfc.open_text_editor(d, CARD_TEXT, home=home)
            nfc.tick_open_app(d)
        return d

    def test_without_chooser(self):
        d = self.run_flow("")
        self.assertEqual(
            d.events,
            [
                "read:home",
                f"tap:{app.NAV_OPTIONS}",
                "read:options",
                f"tap:{nfc.OPTIONS_NFC}",
                "read:tool",  # the ⚙ and the tabs, one read
                "read:tool",
                f"tap:{nfc.PANEL_WRITE}",
                "read:question",
                f"tap:{nfc.WRITER_TEXT} Texte brut",
                "read:question",
                f"tap:{nfc.CONTINUE}",
                "read:step2",
                "tap:EditText",
                f"type:{CARD_TEXT}",
                "read:step2",
                "tap:CheckBox",
                "read:ticked",
            ],
        )
        self.assertEqual(d.reported, [])

    def test_a_chooser_after_a_tap_is_backed_out_of_then_the_screen_read_before_the_next_tap(self):
        for label, under in (
            (app.NAV_OPTIONS, "options"),
            (nfc.PANEL_WRITE, "question"),
            (nfc.CONTINUE, "step2"),
            ("CheckBox", "ticked"),
        ):
            with self.subTest(label=label):
                d = self.run_flow(label)
                at = d.events.index(f"tap:{label}")
                self.assertEqual(d.events[at + 1 : at + 4], ["read:chooser", "back", f"read:{under}"])
                self.assertEqual(d.events.count("back"), 1)
                self.assertEqual(d.reported, [WARNING_FR])
                self.assertEqual(d.events[-1], "read:ticked")


class HomeReuseTest(unittest.TestCase):
    """Step a opens the tool from the home screen's dump that reset_to_home returns: no second reset, no second read."""

    HOME = dump(
        node(rid=app.HOME_ID),
        node(app.NAV_OPTIONS, cls="android.widget.TextView", bounds="[1050,2500][1260,2600]"),
    )

    OPTIONS = dump(node(rid=app.OPTIONS_ID), node(desc=nfc.OPTIONS_NFC, bounds="[0,600][1440,700]"))
    TAB_TAP = ("shell", "input", "tap", "1155", "2550")

    def test_options_from_the_home_dump_without_launch_nor_read(self):
        d = Navigator(self.OPTIONS)
        with mock.patch.object(app, "reset_to_home", mock.Mock(side_effect=AssertionError("reset again"))):
            shown = nfc.open_options(d, parse_dump(self.HOME))
        self.assertEqual(d.calls, [self.TAB_TAP])
        self.assertTrue(nfc.options_shown(shown))

    def test_without_the_home_dump_the_app_is_brought_home_first(self):
        d = Navigator(self.OPTIONS)
        reset = mock.Mock(return_value=parse_dump(self.HOME))
        with mock.patch.object(app, "reset_to_home", reset):
            nfc.open_options(d)
        reset.assert_called_once_with(d)
        self.assertEqual(d.calls, [self.TAB_TAP])

    def test_a_tab_tap_the_page_does_not_follow_is_sent_once_more(self):
        d = TabPhone(self.HOME, self.OPTIONS, taps_needed=2)
        with no_wait():
            shown = nfc.open_options(d, parse_dump(self.HOME))
        self.assertEqual(d.calls, [self.TAB_TAP, self.TAB_TAP])
        self.assertTrue(nfc.options_shown(shown))

    def test_a_page_that_never_comes_fails_after_the_second_tap(self):
        d = TabPhone(self.HOME, self.OPTIONS, taps_needed=3)
        with no_wait(), self.assertRaisesRegex(UiTimeout, "page Options absente"):
            nfc.open_options(d, parse_dump(self.HOME))
        self.assertEqual(d.calls, [self.TAB_TAP, self.TAB_TAP])

    def test_a_tab_without_area_in_the_home_dump_is_waited_for(self):
        hidden = dump(node(rid=app.HOME_ID), node(app.NAV_OPTIONS, cls="android.widget.TextView", bounds="[0,0][0,0]"))
        d = TabPhone(self.HOME, self.OPTIONS, taps_needed=1)
        with no_wait():
            nfc.open_options(d, parse_dump(hidden))
        self.assertEqual(d.calls, [self.TAB_TAP])  # the tab of a fresh read, never the hidden one at (0, 0)

    def test_open_tool_taps_the_entry_from_the_dump_that_showed_options(self):
        tool = dump(
            node(desc=nfc.SETTINGS_LINK, bounds="[1300,100][1400,200]"),
            node(nfc.PANEL_READ, bounds="[0,300][700,400]"),
            node(nfc.PANEL_WRITE, bounds="[700,300][1440,400]"),
        )
        d = Navigator(self.OPTIONS, tool)
        nfc.open_tool(d, home=parse_dump(self.HOME))
        self.assertEqual(d.gestures(), [self.TAB_TAP, ("shell", "input", "tap", "720", "650")])
        self.assertEqual(d.reads, 2)  # the Options page, then the tool

    def test_write_passes_the_home_dump_to_the_editor(self):
        events: list[str] = []
        d = CardPhone(events)
        ctx = Context("nfc_card", d, {"_path": ""})
        home = parse_dump(self.HOME)
        given = []

        def stop(d, text, home=None):
            given.append(home)
            raise UiError("invented stop")

        with (
            mock.patch.object(nfc_card.app, "reset_to_home", lambda d, timeout=30: home),
            mock.patch.object(nfc, "open_text_editor", stop),
            no_wait(),
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaisesRegex(UiError, "invented stop"),
        ):
            nfc_card.CardRun(ctx).write()
        self.assertIs(given[0], home)
        self.assertEqual(events, ["force_stop"])


if __name__ == "__main__":
    unittest.main()
