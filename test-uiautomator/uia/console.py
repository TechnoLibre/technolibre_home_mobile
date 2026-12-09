"""What a person must notice in the run's output: a framed request.

A run's output is mostly progress lines; a request to act (hold a card,
touch the fingerprint sensor) is printed as a box between two blank
lines, its instruction in capitals, so it stands out of them.

Only the standard library; every function takes its output stream, so
the tests drive them without a terminal.
"""

from __future__ import annotations

import sys
from typing import TextIO

INDENT = "    "
#: The width of the box's top and bottom rules. The box has no right
#: side: an emoji is drawn two columns wide by most terminals, one by
#: others, and a right side would not line up on both.
RULE = 64
CARD = "🪪 👉"
TOUCH = "👆"


def box(instruction: str, detail: str = "", icon: str = CARD) -> list[str]:
    """The lines of a request: rules above and below, icon and instruction in capitals, detail as is."""
    lines = ["╔" + "═" * RULE, f"║ {icon} {instruction.upper()}"]
    if detail:
        lines.append(f"║ {detail}")
    lines.append("╚" + "═" * RULE)
    return lines


def print_box(lines: list[str], out: TextIO | None = None, indent: str = INDENT) -> None:
    """Prints the lines of box, indented, with one blank line before and one after."""
    out = sys.stdout if out is None else out
    out.write("\n" + "".join(f"{indent}{line}\n" for line in lines) + "\n")
    out.flush()

