"""Write a test NFC card, touch it again with the app in the background, turn it into a note.

SEMI-AUTOMATIC: a person holds a test NFC card against the phone when the
terminal asks. The scenario never runs with the others: run.py leaves it
out of a run without scenario names (SEMI_AUTOMATIC), so it must be named
(``run.py nfc_card``), AND the configuration key UIA_NFC_CARD must read as
on (1, true, yes, oui or vrai, any case). Otherwise every check is skipped
with the reason.

Each request to the person is a box on the runner's terminal (Context.ask:
an icon and the instruction in capitals): ✋ (REMOVE) to take the card
off the phone, 👉 🪪 (PUT) to lay it on the back of the phone. A card is
read again only when it leaves the phone's field and comes back, so each
PUT follows a REMOVE. A REMOVE box that a step needs before going on
waits for Enter (Context.wait_enter, no timeout); a runner whose input is
no terminal, or is closed, fails the step at once: nobody is there to
press Enter. A PUT box polls the screen for up to CARD_TIMEOUT seconds,
with no key to press, under a countdown (console.Countdown), and ends the
wait with ✅ or ❌. A step whose touch does not come in time fails, naming
the step and what the screen should have shown. A failure of step a or b
ends with the line « ✋ Retirez la carte du téléphone. », so the next run
starts without a card on the phone.

- ``preparer_carte`` (0): REMOVE, then Enter. A card near the phone
  while no ERPLibre screen reads in reader mode makes Android offer a
  choice of app, which stands in front of every screen the next steps
  look for;
- ``ecrire_carte`` (a): only after that Enter, the app is force-stopped
  and started again on its home screen, so no screen of an earlier run
  is in front; then, from that home screen (no second reset),
  Options › Cartes NFC › Écrire › Texte, the text
  ``UIA NFC AAAAMMJJ-HHMMSS``, « Ouvrir ERPLibre au toucher » ticked
  (its hint must show), « Écrire sur la carte »; PUT, until the approach
  screen's heading reads « Carte écrite et vérifiée » (an app built
  before that heading: its result line « Carte écrite et vérifiée. »);
  then REMOVE and Enter, both part of the step, then « Terminé », brought
  into view, closes the screen. A card written but not read back (a blank
  card the write formatted) fails the step: run again with the same card.
  A failed write is left by « Retour ». On a timeout the write is
  cancelled, so the plugin is not left armed;
- ``carte_recue`` (b): the app is brought back to its home screen
  (app.reset_to_home): a card opens « Carte reçue » by itself only from
  there, the NFC settings or a /nfc/ route; then HOME sends it to the
  background; PUT again, and ERPLibre must come up on « Carte reçue »
  showing that text; then REMOVE, with no Enter: step c needs no card.
  The app's notice « Contenu NFC reçu, non vérifié. », which a card
  brings up on any other screen, fails the step at the read that shows
  it, and is closed by its cross: the person has nothing to tap. A
  notice left on the home screen is closed before HOME. The app the
  card starts may leave its window unreadable (null root node): the
  dump's round trip by the home screen (Device.recover_window) brings
  back the same task and screen;
- ``note_de_la_carte`` (c): « Nouvelle note » on that screen; the note
  list must hold a note of that title, which opens with that title; it is
  then deleted through the note list's edit mode (the app may ask for the
  biometric sensor). A note the step could not delete leaves a
  ``MANUAL:`` line naming it.

Each step runs only when the previous one passed, and makes one round
trip by the home screen at most (Device.recoveries). Android's app
chooser, should a card come near anyway, is cancelled by back, never
answered (android.dismiss_app_chooser): at every read of the screen in
steps a, b and c (android.watch_chooser), so before any tap, which
always follows a read; android.MAX_DISMISSALS per step at most, then the
step fails.

Writes: the text and the ERPLibre record on the card (its earlier content
is replaced); one note on the phone, deleted by step c. The card is never
locked nor erased, nothing else is deleted, nothing goes to a server.
"""

from __future__ import annotations

import functools
import time
from typing import Callable, TypeVar

from uia import android, app, chat, console, nfc
from uia.config import _flag
from uia.device import PACKAGE
from uia.errors import AdbError, ScenarioSkipped, UiError, UiTimeout
from uia.lang import tr
from uia.nodes import Node, find_all
from uia.runner import PASS

NAME = "nfc_card"
TITLE = ("Carte NFC, semi-automatique", "NFC card, semi-automatic")
#: run.py runs this scenario only when it is named.
SEMI_AUTOMATIC = True
#: The configuration key that lets it act.
KEY = "UIA_NFC_CARD"
#: Seconds each step waits for the person's touch.
CARD_TIMEOUT = 60.0
#: Seconds between two reads of the screen while waiting; a read itself
#: takes from a tenth of a second (DOM) to two (uiautomator).
POLL = 0.2
#: Seconds the opened note's title field is read again until it holds the title.
NOTE_TITLE_TIMEOUT = 10.0
CHECKS = ("preparer_carte", "ecrire_carte", "carte_recue", "note_de_la_carte")
#: The icon of a request to take the card off the phone.
REMOVE = "✋"
#: The icon of a request to lay the card on the back of the phone.
PUT = "👉 🪪"

GATE = (
    f"{KEY} non activé : scénario semi-automatique, une personne tient une carte NFC de test "
    f"qui sera réécrite ({KEY}=1)",
    f"{KEY} not on: semi-automatic scenario, a person holds a test NFC card that gets rewritten ({KEY}=1)",
)
# A request to the person: (instruction, detail), each a (French, English)
# pair; prompt() prints the instruction in capitals, the detail as is, one
# box line per line of it.
PROMPT_READY = (
    ("Retirez la carte du téléphone", "Take the card off the phone"),
    (
        (
            "Scénario semi-automatique : la carte de test sera réécrite, jamais verrouillée.\n"
            "Gardez-la en main, loin du téléphone, jusqu'à la consigne « Posez la carte ».\n"
            "Appuyez sur Entrée une fois la carte retirée."
        ),
        (
            "Semi-automatic scenario: the test card gets rewritten, never locked.\n"
            "Keep it in hand, away from the phone, until the instruction « Lay the card ».\n"
            "Press Enter once the card is off."
        ),
    ),
)
NO_TERMINAL = {
    console.NOT_TTY: ("l'entrée standard n'est pas un terminal", "standard input is not a terminal"),
    console.CLOSED: ("l'entrée standard est fermée", "standard input is closed"),
}
PROMPT_WRITE = (
    ("Posez la carte au dos du téléphone", "Lay the card on the back of the phone"),
    (
        f"Gardez-la en place jusqu'à « {nfc.APPROACH_WRITTEN_TITLE} ».",
        f"Keep it there until « {nfc.APPROACH_WRITTEN_TITLE} ».",
    ),
)
PROMPT_WRITTEN = (
    ("Retirez la carte du téléphone", "Take the card off the phone"),
    ("Appuyez sur Entrée une fois la carte retirée.", "Press Enter once the card is off."),
)
PROMPT_TOUCH_AGAIN = (
    ("Posez la carte de nouveau au dos du téléphone", "Lay the card again on the back of the phone"),
    ("ERPLibre doit s'ouvrir sur « Carte reçue ».", "ERPLibre must open on « Carte reçue »."),
)
PROMPT_DONE = (("Retirez la carte : vous n'en avez plus besoin", "Take the card off: it is no longer needed"), ("", ""))
#: The line a failure of step a or b ends with.
REMOVE_AFTER_FAILURE = ("✋ Retirez la carte du téléphone.", "✋ Take the card off the phone.")

T = TypeVar("T")


def enabled(config: dict[str, str]) -> bool:
    """Whether UIA_NFC_CARD reads as on (config._flag: 1, true, yes, oui or vrai, any case)."""
    return _flag(config.get(KEY))


def card_text() -> str:
    """The text written on the card, unique to the second, typable by ``input text``."""
    return f"UIA NFC {time.strftime('%Y%m%d-%H%M%S')}"


def prompt(ctx, request: tuple, timeout: float | None = CARD_TIMEOUT, icon: str = PUT) -> None:
    """Prints request, a PROMPT_* pair, as a box (Context.ask) under icon.

    Unless timeout is None, the detail ends with the seconds the card is
    waited for.
    """
    instruction, detail = tr(*request[0]), tr(*request[1])
    if timeout is not None:
        detail += tr(
            f" Attente : {timeout:.0f} s, sans touche à presser.", f" Waiting {timeout:.0f} s, no key to press."
        )
    ctx.ask(instruction, detail.strip(), icon)


def wait_enter(ctx) -> None:
    """Waits, with no timeout, for the person's Enter (Context.wait_enter).

    Once Enter is read, a line says so and that the scenario goes on. Raises
    UiError at once, without reading, when the runner's input is no terminal
    or is closed: the scenario needs a person at a terminal.
    """
    answer = ctx.wait_enter()
    if answer == console.ENTER:
        ctx.log(tr("⏎ Entrée reçue, le test continue…", "⏎ Enter received, the test goes on…"))
        return
    why = tr(*NO_TERMINAL[answer])
    raise UiError(
        tr(
            f"{why} : ce scénario semi-automatique attend une personne au terminal, "
            "qui appuie sur Entrée ; lancez-le depuis un terminal",
            f"{why}: this semi-automatic scenario waits for a person at a terminal "
            "to press Enter; run it from a terminal",
        )
    )


def countdown_text(seconds: int) -> str:
    """The countdown line while a card is waited for."""
    return tr(f"⏳ en attente de la carte… {seconds} s", f"⏳ waiting for the card… {seconds} s")


def wait_card(ctx, step: str, expected: str, poll: Callable[[], T | None], timeout: float = CARD_TIMEOUT) -> T:
    """Calls poll every POLL seconds until it returns something other than None, and returns it.

    A countdown (console.Countdown) shows the seconds left meanwhile, and
    a ✅ or ❌ line ends it. Raises UiTimeout naming the step and what was
    expected once timeout seconds have passed. The clock is read once per
    poll, after it. An exception of poll, and a line the device reports
    (a round trip by the home screen), end the countdown's line first
    (Countdown.close), so they start on a line of their own. The polls
    make one round trip by the home screen at most (Device.recoveries).
    The whole wait is the person's time in the device's profile
    (Profile.person), its reads included.
    """
    start = time.monotonic()
    deadline = start + timeout
    countdown = console.Countdown(timeout, countdown_text, start=start)
    device = ctx.device
    report = device.report

    def report_below(message: str) -> None:
        countdown.close()
        report(message)

    device.report = report_below
    try:
        with device.recoveries(1), device.profile.person():
            return _poll_until(step, expected, poll, timeout, countdown, start, deadline)
    finally:
        device.report = report


def _poll_until(step, expected, poll, timeout, countdown, start, deadline):
    """The loop of wait_card, with its countdown made."""
    now = start
    while True:
        try:
            found = poll()
        except BaseException:
            countdown.close()
            raise
        if found is not None:
            waited = now - start
            countdown.finish(tr(f"✅ carte détectée ({waited:.0f} s)", f"✅ card detected ({waited:.0f} s)"))
            return found
        now = time.monotonic()
        countdown.tick(now)
        if now > deadline:
            countdown.finish(
                tr(
                    f"❌ rien en {timeout:.0f} s (carte non touchée ?)",
                    f"❌ nothing within {timeout:.0f} s (card not touched?)",
                )
            )
            raise UiTimeout(
                tr(
                    f"étape {step} : attendu {expected}, rien en {timeout:.0f} s (carte non touchée ?)",
                    f"step {step}: expected {expected}, nothing within {timeout:.0f} s (card not touched?)",
                )
            )
        time.sleep(POLL)


def bounded(step: Callable[[CardRun], None]) -> Callable[[CardRun], None]:
    """step, bounded: one round trip by the home screen at most, android.MAX_DISMISSALS dismissals of the chooser.

    The bounds are Device.recoveries and android.watch_chooser: every read
    of the step dismisses a chooser it shows.
    """

    @functools.wraps(step)
    def run_bounded(self: CardRun) -> None:
        d = self.ctx.device
        with d.recoveries(1), android.watch_chooser(d, android.MAX_DISMISSALS):
            step(self)

    return run_bounded


def card_off_on_failure(step: Callable[[CardRun], None]) -> Callable[[CardRun], None]:
    """step, ending with the line REMOVE_AFTER_FAILURE when it raises; the exception goes on."""

    @functools.wraps(step)
    def run_then_remove(self: CardRun) -> None:
        try:
            step(self)
        except Exception:
            self.ctx.log(tr(*REMOVE_AFTER_FAILURE))
            raise

    return run_then_remove


class CardRun:
    """The four steps of one run, and the text they share."""

    def __init__(self, ctx):
        self.ctx = ctx
        self.text = card_text()

    def screen(self) -> list[Node] | None:
        """A fresh dump; None when it still shows Android's app chooser, then cancelled by back.

        Within a bounded step the read has dismissed a chooser already
        (android.watch_chooser); outside one, this check does.
        """
        d = self.ctx.device
        nodes = d.dump()
        return None if android.dismiss_app_chooser(d, nodes) else nodes

    def prepare(self) -> None:
        """Step 0: the person takes the card off the phone, then presses Enter (wait_enter).

        Touches no phone.
        """
        ctx = self.ctx
        prompt(ctx, PROMPT_READY, None, REMOVE)
        wait_enter(ctx)
        ctx.log(tr("✅ carte éloignée du téléphone", "✅ card away from the phone"))

    @card_off_on_failure
    @bounded
    def write(self) -> None:
        """Step a: from a fresh start of the app, the card holds the text and the ERPLibre record, read back equal.

        The app is force-stopped, then brought to its home screen
        (app.reset_to_home): a « Carte reçue » left by an earlier run
        never stands in front of the writer. reset_to_home starts the app
        again and reads until its home screen shows, so no pause follows
        the stop; the tool is opened from that home screen's dump (fill),
        then the write armed (arm). Once the card reads written and
        verified (wait_written), the person takes it off (step b reads it
        only when it comes back into the field) and presses Enter
        (wait_enter); then the overlay's « Terminé » is brought into view
        and tapped, and the overlay must close (nfc.close_approach). A
        failed write is left by « Retour » (nfc.back_from_approach) before
        the step fails.
        """
        d = self.ctx.device
        d.force_stop()
        home = app.reset_to_home(d, timeout=60)
        self.fill(home)
        self.arm()
        self.wait_written()

    def fill(self, home: list[Node]) -> None:
        """Step a's contents, from the home screen's dump.

        Écrire › Texte, self.text typed, « Ouvrir ERPLibre au toucher »
        ticked.
        """
        d = self.ctx.device
        nfc.open_text_editor(d, self.text, home=home)
        nfc.tick_open_app(d)

    def arm(self) -> None:
        """« Écrire sur la carte », until the approach screen shows (nfc.arm)."""
        nfc.arm(self.ctx.device)

    def wait_written(self) -> None:
        """Step a once armed: PUT, the outcome read, then REMOVE, Enter and « Terminé » (see write)."""
        ctx, d = self.ctx, self.ctx.device
        prompt(ctx, PROMPT_WRITE)

        def poll() -> tuple[str, str] | None:
            nodes = self.screen()
            return None if nodes is None else nfc.approach_outcome(nodes)

        try:
            kind, message = wait_card(ctx, tr("a (écriture)", "a (write)"), f"« {nfc.APPROACH_WRITTEN_TITLE} »", poll)
        except UiTimeout:
            try:
                nfc.cancel_approach(d)
            except (AssertionError, AdbError):
                pass
            raise
        if kind == "failed":
            try:
                nfc.back_from_approach(d)
            except (AssertionError, AdbError):
                pass
            raise UiError(tr(f"étape a (écriture) : « {message} »", f"step a (write): « {message} »"))
        if kind == "unverified":
            nfc.close_approach(d)
            raise UiError(
                tr(
                    "étape a : carte écrite sans relecture (carte neuve formatée) ; relancez avec la même carte",
                    "step a: written but not read back (blank card formatted); run again with the same card",
                )
            )
        ctx.log(tr(f"✅ Carte écrite et vérifiée : « {self.text} »", f"✅ Card written and verified: « {self.text} »"))
        prompt(ctx, PROMPT_WRITTEN, None, REMOVE)
        wait_enter(ctx)
        nfc.close_approach(d)

    @card_off_on_failure
    @bounded
    def received(self) -> None:
        """Step b: with the app in the background, the card laid again opens « Carte reçue » with the text.

        The app is first brought to its home screen (app.reset_to_home,
        which neither stops it nor clears its data), then sent to the
        background (chat.home): a card opens « Carte reçue » by itself only
        from the home screen, the NFC settings or a /nfc/ route; the write
        wizard, where step a ends, answers it with the notice
        nfc.RECEIVED_NOTICE instead. The notice stays over every route
        until closed: one the home screen's dump shows is closed there
        (nfc.close_received_notice), so a notice read later comes from
        this card. reset_to_home runs with no round trip by the home screen
        (Device.recoveries(0)): the step's one is kept for the reads once
        the card is laid. A read that shows the notice without « Carte
        reçue » ends the wait (the card was detected); the notice is then
        closed, as best it can be, and the step fails naming it, telling
        the person there is nothing to tap. On success the person is told
        to take the card off, with no Enter to press: step c needs no card.
        """
        ctx, d = self.ctx, self.ctx.device
        with d.recoveries(0):
            home = app.reset_to_home(d)
        nfc.close_received_notice(d, home)
        chat.home(d)
        prompt(ctx, PROMPT_TOUCH_AGAIN)
        heading_seen = False

        def poll() -> list[Node] | None:
            nonlocal heading_seen
            screen = self.screen()
            if screen is None:
                return None
            nodes = [n for n in screen if n.package == PACKAGE]
            if find_all(nodes, text=nfc.RECEIVED_HEADING):
                heading_seen = True
                return nodes if find_all(nodes, contains=self.text) else None
            return nodes if find_all(nodes, text=nfc.RECEIVED_NOTICE) else None

        try:
            nodes = wait_card(
                ctx,
                tr("b (carte reçue)", "b (card received)"),
                tr(
                    f"« {nfc.RECEIVED_HEADING} » avec « {self.text} »",
                    f"« {nfc.RECEIVED_HEADING} » with « {self.text} »",
                ),
                poll,
            )
        except UiTimeout as exc:
            if heading_seen:
                raise UiError(
                    tr(
                        f"étape b : « {nfc.RECEIVED_HEADING} » s'affiche sans « {self.text} »",
                        f"step b: « {nfc.RECEIVED_HEADING} » shows without « {self.text} »",
                    )
                ) from exc
            raise
        if not find_all(nodes, text=nfc.RECEIVED_HEADING):
            try:
                nfc.close_received_notice(d, nodes)
            except (AssertionError, AdbError):
                pass
            raise UiError(
                tr(
                    f"étape b : l'app montre l'avis « {nfc.RECEIVED_NOTICE} » au lieu de "
                    f"« {nfc.RECEIVED_HEADING} » : elle n'ouvre une carte d'elle-même que depuis "
                    "l'accueil, les Réglages NFC ou /nfc/… ; rien à toucher, pas même « Ouvrir » : "
                    "le test ferme l'avis, à défaut l'arrêt forcé de la prochaine exécution",
                    f"step b: the app shows the notice « {nfc.RECEIVED_NOTICE} » instead of "
                    f"« {nfc.RECEIVED_HEADING} »: it opens a card by itself only from its home "
                    "screen, the NFC settings or /nfc/…; nothing to tap, not even « Ouvrir »: "
                    "the test closes the notice, failing that the next run's force-stop does",
                )
            )
        ctx.log(f"« {nfc.RECEIVED_HEADING} » : « {self.text} »")
        prompt(ctx, PROMPT_DONE, None, REMOVE)

    @bounded
    def note(self) -> None:
        """Step c: « Nouvelle note » makes a note of that title; it opens, then is deleted."""
        ctx, d = self.ctx, self.ctx.device
        title = self.text
        app.tap_in_view(d, text=nfc.RECORD_NEW_NOTE, class_name="Button")
        failure: BaseException | None = None
        try:
            d.wait_for(timeout=10, text=nfc.NOTE_IMPORTED.format(title=title))
            app.open_notes_list(d, app.reset_to_home(d))
            shown = app.open_note(d, title).text
            # The field may show before the note's title fills it: read until it holds the title
            deadline = time.monotonic() + NOTE_TITLE_TIMEOUT
            while shown != title and time.monotonic() < deadline:
                time.sleep(POLL)
                shown = d.wait_for(timeout=NOTE_TITLE_TIMEOUT, resource_id=app.NOTE_TITLE_ID).text
            if shown != title:
                raise UiError(
                    tr(f"titre de la note : {shown!r}, attendu {title!r}", f"note title: {shown!r}, expected {title!r}")
                )
            ctx.log(tr(f"note « {title} » trouvée et ouverte", f"note « {title} » found and opened"))
        except (AssertionError, AdbError) as exc:
            failure = exc
        try:
            nfc.delete_own_note(ctx, title)
            ctx.log(tr(f"note « {title} » supprimée", f"note « {title} » deleted"))
        except Exception:  # noqa: BLE001 — reported as MANUAL, then raised unless an earlier failure is the one shown
            ctx.manual(tr(f"supprimer la note « {title} »", f"delete the note « {title} »"))
            if failure is None:
                raise
        if failure is not None:
            raise failure


def run(ctx) -> None:
    if not enabled(ctx.config):

        def skip() -> None:
            raise ScenarioSkipped(tr(*GATE))

        for name in CHECKS:
            ctx.check(name, skip)
        return
    state = CardRun(ctx)
    steps = dict(zip(CHECKS, (state.prepare, state.write, state.received, state.note), strict=True))

    def after(previous: str, fn: Callable[[], None]) -> Callable[[], None]:
        def call() -> None:
            if not any(r.name == previous and r.status == PASS for r in ctx.results):
                raise ScenarioSkipped(tr(f"{previous} n'a pas réussi", f"{previous} did not pass"))
            fn()

        return call

    ctx.check(CHECKS[0], steps[CHECKS[0]])
    for previous, name in zip(CHECKS, CHECKS[1:]):
        ctx.check(name, after(previous, steps[name]))
