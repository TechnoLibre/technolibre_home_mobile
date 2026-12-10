"""Preparing text for ``adb shell input text``.

``adb shell`` joins its arguments into one command line that the phone's
``sh`` parses again, and ``input text`` then reads ``%s`` as a space. So a
space becomes ``%s`` and the whole argument is single-quoted for the phone's
shell, which protects ``" ' $ ` ; & | < > ( ) * \\`` and the like.

``input text`` only types what the virtual keyboard map knows: printable
ASCII. An accented letter (``é``) or an emoji is dropped or aborts the
command, depending on the Android version, so escape_input_text refuses it
rather than let a scenario type something else than it believes. Test data
stays ASCII; a label with accents is still FOUND on screen, only TYPING it
is impossible.
"""

from __future__ import annotations

import shlex

from .lang import tr


class UnsupportedText(ValueError):
    """The text holds a character ``input text`` cannot type."""


def check_typable(text: str, secret: bool = False) -> None:
    """Raises UnsupportedText unless every character is printable ASCII.

    A literal ``%s`` is refused too: ``input text`` would type a space.
    With secret, the message names no character of text.
    """
    for ch in text:
        if not (32 <= ord(ch) < 127):
            shown = "(secret)" if secret else repr(ch)
            raise UnsupportedText(
                tr(
                    f"caractère non tapable par « input text » : {shown} (ASCII imprimable seulement)",
                    f"character « input text » cannot type: {shown} (printable ASCII only)",
                )
            )
    if "%s" in text:
        raise UnsupportedText(tr("« %s » serait tapé comme une espace", "« %s » would be typed as a space"))


def escape_input_text(text: str, secret: bool = False) -> str:
    """The single argument to pass after ``input text`` through ``adb shell``.

    Raises UnsupportedText for text check_typable refuses, and for an empty
    string (``input text ''`` fails on the phone); with secret, the message
    names no character of text.
    """
    if text == "":
        raise UnsupportedText(tr("texte vide", "empty text"))
    check_typable(text, secret=secret)
    return shlex.quote(text.replace(" ", "%s"))
