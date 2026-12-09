"""What a person must notice in the run's output: a framed request, a countdown, a wait for Enter.

A run's output is mostly progress lines; a request to act (hold a card,
touch the fingerprint sensor) is printed as a box between two blank
lines, its instruction in capitals, so it stands out of them. While the
person is waited for, Countdown shows the seconds left: on a terminal
one line rewritten in place, elsewhere (a log, a pipe) one line every
``every`` seconds, so a log is not filled with a line per read.
wait_enter waits for the person's Enter, only on a terminal.

Only the standard library; every function takes its output or input
stream, and Countdown the readings of its caller's clock, so the tests
drive them without a terminal nor a real clock.
"""

from __future__ import annotations

import math
import sys
import time
from typing import Callable, TextIO

INDENT = "    "
#: The width of the box's top and bottom rules. The box has no right
#: side: an emoji is drawn two columns wide by most terminals, one by
#: others, and a right side would not line up on both.
RULE = 64
CARD = "🪪 👉"
TOUCH = "👆"


#: What wait_enter returns: a line was read; the stream is no terminal; the stream is closed.
ENTER, NOT_TTY, CLOSED = "enter", "not_tty", "closed"


def box(instruction: str, detail: str = "", icon: str = CARD) -> list[str]:
    """The lines of a request: rules above and below, icon and instruction in capitals, detail as is.

    Each line of detail (split on newlines) is a line of the box.
    """
    lines = ["╔" + "═" * RULE, f"║ {icon} {instruction.upper()}"]
    if detail:
        lines += [f"║ {line}" for line in detail.split("\n")]
    lines.append("╚" + "═" * RULE)
    return lines


def print_box(lines: list[str], out: TextIO | None = None, indent: str = INDENT) -> None:
    """Prints the lines of box, indented, with one blank line before and one after."""
    out = sys.stdout if out is None else out
    out.write("\n" + "".join(f"{indent}{line}\n" for line in lines) + "\n")
    out.flush()


def is_tty(out: TextIO) -> bool:
    """Whether out is a terminal; a stream without isatty counts as not one."""
    try:
        return bool(out.isatty())
    except (AttributeError, ValueError):
        return False


def wait_enter(stream: TextIO | None = None) -> str:
    """Waits, with no timeout, for one line on stream (sys.stdin when None): the person pressing Enter.

    Returns ENTER once a line is read. A stream that is no terminal (a
    pipe, /dev/null, a job without a console) returns NOT_TTY without
    reading: nobody is there to press Enter. A missing or closed stream,
    or an end of file, returns CLOSED. Ctrl+C is not caught.
    """
    stream = sys.stdin if stream is None else stream
    if stream is None or getattr(stream, "closed", False):
        return CLOSED
    if not is_tty(stream):
        return NOT_TTY
    try:
        line = stream.readline()
    except (OSError, ValueError):
        return CLOSED
    return ENTER if line else CLOSED


class Countdown:
    """The seconds left out of total, shown with text(n) while a person is waited for.

    tick(now) is called at each read of the screen. On a tty (tty None:
    the stream's isatty) the line is rewritten in place with a carriage
    return whenever the number of seconds changes; otherwise a line is
    written at the first tick, then once every ``every`` seconds. finish()
    ends the line on a tty and writes the outcome line. start and now are
    readings of the caller's clock, so the countdown reads no clock of its
    own; start None and now None read time.monotonic.
    """

    def __init__(
        self,
        total: float,
        text: Callable[[int], str],
        out: TextIO | None = None,
        tty: bool | None = None,
        every: float = 10.0,
        start: float | None = None,
        indent: str = INDENT,
    ):
        self.total = total
        self.text = text
        self.out = sys.stdout if out is None else out
        self.tty = is_tty(self.out) if tty is None else tty
        self.every = every
        self.indent = indent
        self.started = time.monotonic() if start is None else start
        self._shown: int | None = None
        self._width = 0
        self._bucket: int | None = None

    def elapsed(self, now: float | None = None) -> float:
        """Seconds from start to now, never below 0."""
        return max(0.0, (time.monotonic() if now is None else now) - self.started)

    def remaining(self, now: float | None = None) -> int:
        """Whole seconds left at now, rounded up, never below 0."""
        return max(0, math.ceil(self.total - self.elapsed(now)))

    def tick(self, now: float | None = None) -> None:
        """Shows the seconds left at now, in place on a tty, else at most once per ``every`` seconds."""
        elapsed = self.elapsed(now)
        left = max(0, math.ceil(self.total - elapsed))
        if self.tty:
            if left == self._shown:
                return
            line = self.indent + self.text(left)
            self.out.write("\r" + line + " " * max(0, self._width - len(line)))
            self._width = len(line)
        else:
            bucket = int(elapsed // self.every) if self.every > 0 else 0
            if bucket == self._bucket:
                return
            self._bucket = bucket
            self.out.write(self.indent + self.text(left) + "\n")
        self._shown = left
        self.out.flush()

    def close(self) -> None:
        """Ends the in-place line on a tty, keeping its last count, so what follows starts on a line of its own."""
        if self.tty and self._width:
            self.out.write("\n")
            self.out.flush()
            self._width = 0

    def finish(self, outcome: str) -> None:
        """Clears the in-place line on a tty, then writes outcome on a line of its own."""
        if self.tty and self._width:
            self.out.write("\r" + " " * self._width + "\r")
        self.out.write(self.indent + outcome + "\n")
        self.out.flush()
