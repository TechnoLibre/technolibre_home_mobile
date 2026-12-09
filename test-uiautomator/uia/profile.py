"""Where a check's time goes: the phone's commands by kind, the person, the rest.

Device.adb times every adb command and files it under one kind
(classify); Device.dump times a screen read from the DOM apart, under
"dom", counted only when the DOM gave the dump. Context.check resets the
profile before each check and prints summary_line after the check's
status line.

Time spent waiting for the person (Context.wait_enter, nfc_card.wait_card)
is counted by Profile.person: the commands sent meanwhile are not filed
under their kind, since they wait on the person, not on the phone. What
is left of the check's time once the phone and the person are taken out
(sleeps, the toolkit's own work) reads as the waits.

The clock is time.perf_counter, which the tests that drive time.monotonic
leave alone.
"""

from __future__ import annotations

import contextlib
import time
from dataclasses import dataclass
from typing import Callable, Iterator, Sequence

from .lang import tr

#: The kinds, in the order the line shows them.
KINDS = ("dom", "uiautomator", "tap", "swipe", "text", "key", "launch", "other")
#: Per kind: ((French singular, plural), (English singular, plural)).
LABELS = {
    "dom": (("lecture DOM", "lectures DOM"), ("DOM read", "DOM reads")),
    "uiautomator": (("lecture uiautomator", "lectures uiautomator"), ("uiautomator read", "uiautomator reads")),
    "tap": (("appui", "appuis"), ("tap", "taps")),
    "swipe": (("glissement", "glissements"), ("swipe", "swipes")),
    "text": (("saisie", "saisies"), ("text input", "text inputs")),
    "key": (("touche", "touches"), ("key", "keys")),
    "launch": (("lancement", "lancements"), ("launch", "launches")),
    "other": (("autre commande adb", "autres commandes adb"), ("other adb command", "other adb commands")),
}
#: The ``input`` sub-commands and the kind of each; any other ``input`` is a key.
INPUT_KINDS = {"tap": "tap", "swipe": "swipe", "text": "text"}
#: Person time, or the time of a kind that counts no command, under this
#: many seconds is left out of the line.
PERSON_SHOWN = 0.05


def classify(args: Sequence[str]) -> tuple[str, int]:
    """(kind, count) of the adb command ``adb args``.

    ``shell uiautomator dump`` is one uiautomator read; the ``exec-out
    cat`` that fetches the dump adds its time to the same read and counts
    for none. ``shell input`` is a tap, a swipe (long_press included), a
    text input, or a key for keyevent, keycombination and the rest.
    ``shell am start`` and ``shell monkey`` launch the app. Anything else
    (dumpsys, getprop, wm, force-stop, forward, screencap) is "other".
    """
    words = tuple(args)
    if words[:2] == ("exec-out", "cat"):
        return "uiautomator", 0
    shell = words[1:] if words[:1] == ("shell",) else ()
    if shell[:2] == ("uiautomator", "dump"):
        return "uiautomator", 1
    if shell[:1] == ("input",):
        return INPUT_KINDS.get(shell[1] if len(shell) > 1 else "", "key"), 1
    if shell[:2] == ("am", "start") or shell[:1] == ("monkey",):
        return "launch", 1
    return "other", 1


@dataclass(frozen=True)
class Summary:
    """A profile at one moment: the seconds since reset, the counts and seconds per kind, the person's seconds."""

    total: float
    counts: dict[str, int]
    seconds: dict[str, float]
    person: float

    @property
    def phone(self) -> float:
        """Seconds of every filed command."""
        return sum(self.seconds.values())

    @property
    def waits(self) -> float:
        """What is left of total once the phone and the person are taken out, never below 0."""
        return max(0.0, self.total - self.phone - self.person)


class Profile:
    """The counts and seconds per kind since reset(), and the seconds spent waiting for the person."""

    def __init__(self, clock: Callable[[], float] = time.perf_counter):
        self.clock = clock
        self._person_depth = 0
        self.reset()

    def reset(self) -> None:
        """Starts over: the clock from now, every count and second at 0.

        A person block open across the reset stays open: its commands are
        still not filed, and only its time after the reset is the person's.
        """
        self.started = self.clock()
        self.counts = dict.fromkeys(KINDS, 0)
        self.seconds = dict.fromkeys(KINDS, 0.0)
        self.person_seconds = 0.0

    def add(self, kind: str, seconds: float, count: int = 1) -> None:
        """Files count commands of kind that took seconds; nothing while the person is waited for."""
        if self._person_depth:
            return
        self.counts[kind] += count
        self.seconds[kind] += max(0.0, seconds)

    def record(self, args: Sequence[str], seconds: float) -> None:
        """Files the adb command ``adb args`` that took seconds (classify)."""
        kind, count = classify(args)
        self.add(kind, seconds, count)

    @property
    def phone_seconds(self) -> float:
        """Seconds of every command filed so far."""
        return sum(self.seconds.values())

    @contextlib.contextmanager
    def person(self) -> Iterator[None]:
        """Within the block, the time goes to the person and no command is filed; nested blocks count once."""
        start = self.clock()
        self._person_depth += 1
        try:
            yield
        finally:
            self._person_depth -= 1
            if not self._person_depth:
                self.person_seconds += self.clock() - max(start, self.started)

    def summary(self) -> Summary:
        """The profile now, as a Summary."""
        return Summary(self.clock() - self.started, dict(self.counts), dict(self.seconds), self.person_seconds)


def _seconds(value: float) -> str:
    """value with one decimal, a comma in French."""
    text = f"{value:.1f}"
    return tr(text.replace(".", ","), text)


def summary_line(summary: Summary) -> str | None:
    """The line of a check's profile; None when no command was filed.

    « ⏱ 31 s : 12 lectures DOM (0,4 s), 14 appuis (10,5 s), attentes 9,8 s,
    attente de la personne 45,0 s »: the kinds that count at least one
    command or PERSON_SHOWN seconds (a DOM read given up, its seconds
    filed without a count, reads « 0 lecture DOM »), in KINDS order, then
    the waits, then the person when waited for. French takes the singular
    for 0 and 1, English for 1 alone.
    """
    if not any(summary.counts.values()):
        return None
    parts = []
    for kind in KINDS:
        count = summary.counts[kind]
        if not count and summary.seconds[kind] < PERSON_SHOWN:
            continue
        (fr_one, fr_many), (en_one, en_many) = LABELS[kind]
        french, english = (fr_one if count <= 1 else fr_many), (en_one if count == 1 else en_many)
        parts.append(f"{count} {tr(french, english)} ({_seconds(summary.seconds[kind])} s)")
    parts.append(tr(f"attentes {_seconds(summary.waits)} s", f"waits {_seconds(summary.waits)} s"))
    if summary.person >= PERSON_SHOWN:
        person = _seconds(summary.person)
        parts.append(tr(f"attente de la personne {person} s", f"waiting for the person {person} s"))
    total = f"{summary.total:.0f}"
    return tr(f"⏱ {total} s : ", f"⏱ {total} s: ") + ", ".join(parts)
