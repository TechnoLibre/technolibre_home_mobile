"""Masking the secrets of a run (passwords, the ntfy setup link) in what it writes.

A Redactor holds the secrets known to one run and replaces each of them
with MASK in any text: the adb command lines printed by --verbose, the
messages of the exceptions, the lines a scenario prints, the dumps saved
under ``out/``. MASK has a fixed width, so the length of a secret is not
told either.

A secret reaches those texts in other spellings than its own: ``input
text`` receives it with its spaces as ``%s`` and single-quoted for the
phone's shell (textinput), and a uiautomator dump escapes ``& < > "`` in
its attributes. forms() lists every spelling, and each one is masked.

A secret also reaches them misspelled: ``input text`` that drops or garbles
a character leaves in the field a link that is neither the link nor holds
the token, yet tells all of the token but one character. So the masking
goes by pattern as well, whatever was registered: the value of every
credential parameter (CREDENTIAL_PARAM, ``token=…`` and its URL-encoded
``token%3D…``) and the text of every dump node that starts with
SETUP_LINK_SCHEME. mask_fields() masks the text of every editable field of
a dump, for a screen on which a secret was typed.
"""

from __future__ import annotations

import re
import shlex
from urllib.parse import parse_qs
from xml.sax.saxutils import escape

MASK = "***"

# The query keys of a setup link that carry a credential rather than an address.
SECRET_QUERY_KEY = re.compile(r"(?i)token|secret|key|pass|auth")

# A credential parameter in any text: its key (group 1, kept) and its value
# (masked). The value stops where a query, an attribute or a quoted word
# ends; it is never empty, so an attribute such as ``password="false"`` of a
# dump is left whole.
CREDENTIAL_PARAM = re.compile(r"""(?i)((?:token|secret|key|pass|auth)[^=&\s"'<>]*(?:=|%3D))[^&\s"'<>]+""")

# The scheme of a setup link: a dump node whose text starts with it shows a
# link, complete or not, and its whole text is masked.
SETUP_LINK_SCHEME = "erplibre-ntfy:"
_LINK_TEXT = re.compile(r'(?<=\s)text="' + re.escape(SETUP_LINK_SCHEME) + r'[^"]*"')
_NODE = re.compile(r"<node\b[^>]*>")
_TEXT_ATTR = re.compile(r'(?<=\s)text="[^"]*"')
_EDITABLE_CLASS = re.compile(r'\sclass="[^"]*EditText"')


def forms(secret: str) -> set[str]:
    """The spellings of secret that a command line, an error or a dump may hold."""
    spaced = secret.replace(" ", "%s")
    out = {secret, spaced, shlex.quote(secret), shlex.quote(spaced)}
    for value in (secret, spaced):
        out.add(escape(value))
        out.add(escape(value, {'"': "&quot;"}))
        out.add(escape(value, {'"': "&quot;", "'": "&apos;"}))
    return {f for f in out if f}


def link_secrets(link: str) -> list[str]:
    """The link itself and the value of each credential its query carries (``token``…).

    The token alone is a secret too: a screen or an error may show it out
    of its link.
    """
    if not link:
        return []
    query = link.split("?", 1)[1] if "?" in link else ""
    values = [v for key, vs in parse_qs(query).items() if SECRET_QUERY_KEY.search(key) for v in vs]
    return [link] + [v for v in values if v]


def mask_patterns(text: str) -> str:
    """text with every credential value and every setup link text of a dump masked."""
    text = CREDENTIAL_PARAM.sub(lambda m: m.group(1) + MASK, text)
    return _LINK_TEXT.sub(f'text="{MASK}"', text)


def mask_fields(xml: str) -> str:
    """xml (a uiautomator dump) with the text of every EditText node masked.

    A field a secret was typed into may hold it misspelled or cut short,
    which no registered spelling matches; the class of the node, not its
    text, chooses what is masked.
    """

    def field(m: re.Match) -> str:
        tag = m.group(0)
        return _TEXT_ATTR.sub(f'text="{MASK}"', tag) if _EDITABLE_CLASS.search(tag) else tag

    return _NODE.sub(field, xml)


class Redactor:
    """The secrets of one run, and their masking."""

    def __init__(self) -> None:
        self._forms: list[str] = []

    def add(self, *secrets: str) -> None:
        """Registers each non-empty secret; an empty value is ignored."""
        for secret in secrets:
            if not secret:
                continue
            for f in forms(secret):
                if f not in self._forms:
                    self._forms.append(f)
        # The longest first: a spelling that contains another is masked whole.
        self._forms.sort(key=len, reverse=True)

    def holds(self, text: str) -> bool:
        """Whether text holds any spelling of a registered secret, or a pattern of one."""
        return any(f in text for f in self._forms) or mask_patterns(text) != text

    def redact(self, text: str) -> str:
        """text with every spelling of every registered secret, then every pattern, masked."""
        for f in self._forms:
            if f in text:
                text = text.replace(f, MASK)
        return mask_patterns(text)

    def __bool__(self) -> bool:
        return bool(self._forms)
