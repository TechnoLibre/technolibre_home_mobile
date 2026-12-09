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
from uia.device import KEYCODE_BACK  # noqa: E402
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
    """A RecordingDevice whose dumps are the given XML texts, in turn, then the last one; reports are recorded."""

    def __init__(self, *dumps: str):
        super().__init__()
        self.dumps = list(dumps) or [dump()]
        self.reported: list[str] = []
        self.report = self.reported.append

    def dump(self, retries=3):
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
        mock.patch.object(nfc, "open_text_editor", lambda d, text: events.append("editor")),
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

        def unreachable(d, text):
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
        d = Recorder(CHOOSER_FR, dump(node(rid=app.HOME_ID)))
        ctx = Context("nfc_card", d, {"_path": ""})

        def stop(d, text):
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


if __name__ == "__main__":
    unittest.main()
