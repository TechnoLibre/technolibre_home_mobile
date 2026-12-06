"""Pure parsers of what Android dumps about notifications, services and jobs.

No adb here: each function takes the text a command printed and returns
data, so the tests feed them invented outputs.

``adb shell dumpsys notification --noredact`` prints one block per posted
notification, starting with a ``NotificationRecord(…)`` header line::

    NotificationRecord(0x…: pkg=P … id=N tag=T importance=4 key=…: Notification(channel=C …
        … vis=PRIVATE publicVersion=Notification(…)))   (one line)
      uid=… userId=0
      flags=AUTO_CANCEL
      notification=
          …
          actions={
              [0] "Répondre" -> PendingIntent{…}
            }
          extras={
              android.title=String (Bob)
              android.text=String (hello)
          }
      publicNotification=
          extras={
              android.title=String (Nouveau message — server)
          }
      mChannel=NotificationChannel{mId='C', …}

The header carries the package, id, tag, channel and visibility; the
``notification=`` block the actions and the extras, in clear with
``--noredact``; the ``publicNotification=`` block (``publicVersion={`` on
some versions) the lock-screen version. parse_notifications splits the
text by record and keeps the lock-screen block's text apart, so a check
can tell what the locked screen may show from what it may not.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

VISIBILITY_BY_INT = {"1": "PUBLIC", "0": "PRIVATE", "-1": "SECRET"}

_RECORD_RE = re.compile(r"^(\s*)NotificationRecord\(")
_SECTION_RE = re.compile(r"^\s{0,2}\S[^=]*:\s*$")
_ACTION_RE = re.compile(r'^\s*\[(\d+)\] "(.*)" -> ')
_EXTRA_RE = re.compile(r"^\s*([A-Za-z][\w.]*)=([\w$.\[\]]+) \((.*)$")
_PUBLIC_LABELS = ("publicNotification=", "publicVersion={", "publicVersion=")
_KEY_LINE_RE = re.compile(r"^\s*[A-Za-z][\w.]*[=:{]")


@dataclass
class NotificationRecord:
    """One posted notification as dumpsys shows it.

    visibility is PUBLIC, PRIVATE, SECRET or "" when not printed.
    private_text is every line of the record except the lock-screen block,
    public_text that block alone ("" when none). actions are the button
    labels in order; extras maps an extra's key to its printed value.
    """

    package: str
    id: int
    tag: str | None
    channel: str
    importance: int | None
    visibility: str
    has_public_version: bool
    flags: str
    actions: list[str] = field(default_factory=list)
    extras: dict[str, str] = field(default_factory=dict)
    private_text: str = ""
    public_text: str = ""

    @property
    def title(self) -> str:
        """``android.title``, else the conversation title, else ""."""
        return self.extras.get("android.title") or self.extras.get("android.conversationTitle") or ""

    @property
    def text(self) -> str:
        """``android.text``, else ``android.bigText``, else ""."""
        return self.extras.get("android.text") or self.extras.get("android.bigText") or ""

    def shows(self, needle: str) -> bool:
        """Whether needle is anywhere in the record outside its lock-screen version."""
        return needle in self.private_text

    def short(self) -> str:
        """A one-line description for logs: package, tag, channel, visibility and title."""
        return f"{self.package} tag={self.tag} channel={self.channel} vis={self.visibility} title={self.title!r}"


def _indent(line: str) -> int:
    return len(line) - len(line.lstrip(" "))


def _record_blocks(text: str) -> list[list[str]]:
    """The lines of each posted record: from its header to the next header or section title.

    When the text has a « Notification List: » section, only its records
    count: the snoozed and enqueued ones that follow are not on screen.
    """
    lines = text.splitlines()
    sectioned = any(_SECTION_RE.match(ln) and "Notification List" in ln for ln in lines)
    in_list = not sectioned
    blocks: list[list[str]] = []
    current: list[str] | None = None
    for line in lines:
        if _RECORD_RE.match(line):
            current = [line] if in_list else None
            if current is not None:
                blocks.append(current)
        elif line.strip() and _SECTION_RE.match(line) and (current is None or _indent(line) < _indent(current[0])):
            in_list = not sectioned or "Notification List" in line
            current = None
        elif current is not None:
            current.append(line)
    return blocks


def _split_public(lines: list[str]) -> tuple[list[str], list[str]]:
    """(the record without its lock-screen block, that block).

    The block is the label line (publicNotification= or publicVersion={)
    and what follows it more indented; it ends at the first ``key=`` line
    indented as much as the label or less.
    """
    for i, line in enumerate(lines[1:], start=1):
        stripped = line.strip()
        if any(stripped.startswith(label) for label in _PUBLIC_LABELS):
            depth = _indent(line)
            end = i + 1
            while end < len(lines):
                nxt = lines[end]
                if nxt.strip() and _indent(nxt) <= depth and _KEY_LINE_RE.match(nxt):
                    break
                end += 1
            return lines[:i] + lines[end:], lines[i:end]
    return lines, []


def _header_field(header: str, pattern: str) -> str | None:
    m = re.search(pattern, header)
    return m.group(1) if m else None


def _parse_extras(lines: list[str]) -> dict[str, str]:
    """The ``key=Type (value)`` lines of the extras blocks; a value may run over several lines."""
    extras: dict[str, str] = {}
    inside = False
    pending: tuple[str, list[str]] | None = None
    for line in lines:
        stripped = line.strip()
        if pending is not None:
            key, parts = pending
            if stripped.endswith(")"):
                parts.append(line.rstrip()[:-1])
                extras.setdefault(key, "\n".join(parts).strip())
                pending = None
            else:
                parts.append(line.rstrip())
            continue
        if stripped.startswith("extras={"):
            inside = True
            continue
        if inside and stripped == "}":
            inside = False
            continue
        if not inside:
            continue
        m = _EXTRA_RE.match(line)
        if not m:
            continue
        key, rest = m.group(1), m.group(3).rstrip()
        if rest.endswith(")"):
            extras.setdefault(key, rest[:-1])
        else:
            pending = (key, [rest])
    return extras


def _parse_actions(lines: list[str]) -> list[str]:
    actions: list[str] = []
    inside = False
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("actions={"):
            inside = True
            continue
        if inside and stripped.startswith("}"):
            inside = False
            continue
        if inside:
            m = _ACTION_RE.match(line)
            if m:
                actions.append(m.group(2))
    return actions


def _visibility(header: str, lines: list[str]) -> str:
    """The notification's own visibility: the header's first ``vis=``, else the body's ``vis=`` integer."""
    head = header.split("publicVersion=", 1)[0]
    m = re.search(r"\bvis=([A-Z]+)", head)
    if m:
        return m.group(1)
    for line in lines:
        m = re.match(r"^\s*vis=(-?\d+)\s*$", line)
        if m:
            return VISIBILITY_BY_INT.get(m.group(1), m.group(1))
    return ""


def parse_notifications(text: str) -> list[NotificationRecord]:
    """The records of a ``dumpsys notification --noredact`` output, in the order printed."""
    records: list[NotificationRecord] = []
    for block in _record_blocks(text):
        header = block[0]
        own, public = _split_public(block)
        tag = _header_field(header, r" tag=(.*?) importance=")
        if tag is None:
            tag = _header_field(header, r" tag=(\S+)")
        if tag == "null":
            tag = None
        channel = _header_field(header, r"Notification\(channel=([^\s)]+)")
        if channel is None:
            channel = next(
                (
                    m.group(1)
                    for line in block
                    if (m := re.search(r"mChannel=NotificationChannel\{mId='([^']*)'", line))
                ),
                "",
            )
        importance = _header_field(header, r" importance=(-?\d+)")
        flags = next((ln.strip()[len("flags=") :] for ln in block[1:] if ln.strip().startswith("flags=")), "")
        has_public = "publicVersion=Notification(" in header or any(ln.strip() not in ("", "None") for ln in public[1:])
        records.append(
            NotificationRecord(
                package=_header_field(header, r"\bpkg=(\S+)") or "",
                id=int(_header_field(header, r"\bid=(-?\d+)") or 0),
                tag=tag,
                channel=channel or "",
                importance=int(importance) if importance is not None else None,
                visibility=_visibility(header, own),
                has_public_version=has_public,
                flags=flags,
                actions=_parse_actions(own),
                extras=_parse_extras(own),
                private_text="\n".join(own),
                public_text="\n".join(public),
            )
        )
    return records


def of_package(records: list[NotificationRecord], package: str) -> list[NotificationRecord]:
    """The records posted by package."""
    return [r for r in records if r.package == package]


def showing(records: list[NotificationRecord], needle: str) -> list[NotificationRecord]:
    """The records whose own text (lock-screen version excluded) holds needle."""
    return [r for r in records if r.shows(needle)]


# ── Lock-screen redaction (NotificationModel.redactionOf / visibility) ───

HIDDEN, ALLOWED, UNKNOWN = "HIDDEN", "ALLOWED", "UNKNOWN"


def setting_int(output: str) -> int | None:
    """The integer ``settings get`` printed, None for ``null`` or anything else."""
    value = output.strip()
    return int(value) if re.fullmatch(r"-?\d+", value) else None


def redaction_of(show_notifications: int | None, allow_private: int | None) -> str:
    """Whether Android hides private content on the locked screen, as the app reads it.

    lock_screen_show_notifications 0 or lock_screen_allow_private_notifications
    0 is HIDDEN; both 1 is ALLOWED; otherwise (a setting unread) UNKNOWN.
    """
    if show_notifications == 0 or allow_private == 0:
        return HIDDEN
    if show_notifications is None or allow_private is None:
        return UNKNOWN
    return ALLOWED


def expected_visibility(redaction: str) -> str:
    """The visibility of a « Masqué quand verrouillé » notification: PRIVATE where Android hides, else SECRET."""
    return "PRIVATE" if redaction == HIDDEN else "SECRET"


# ── Services (dumpsys activity services) ─────────────────────────────────


@dataclass
class ServiceRecord:
    """One running service: its full component, whether it is in the foreground, and its notification id."""

    component: str
    foreground: bool
    foreground_id: int | None
    foreground_channel: str


_SERVICE_RE = re.compile(r"^\s*\* ServiceRecord\{\S+ u\d+ (\S+?)(?:\s|\})")


def parse_services(text: str) -> list[ServiceRecord]:
    """The ServiceRecord blocks of ``dumpsys activity services``; a short component is expanded.

    ``ca.erplibre.home/.chatpush.X`` becomes ``ca.erplibre.home/ca.erplibre.home.chatpush.X``.
    """
    records: list[ServiceRecord] = []
    current: ServiceRecord | None = None
    for line in text.splitlines():
        m = _SERVICE_RE.match(line)
        if m:
            component = m.group(1)
            if "/" in component:
                pkg, cls = component.split("/", 1)
                if cls.startswith("."):
                    component = f"{pkg}/{pkg}{cls}"
            current = ServiceRecord(component, False, None, "")
            records.append(current)
            continue
        if current is None:
            continue
        fg = re.search(r"\bisForeground=(true|false)", line)
        if fg:
            current.foreground = fg.group(1) == "true"
            fid = re.search(r"\bforegroundId=(-?\d+)", line)
            if fid:
                current.foreground_id = int(fid.group(1))
            ch = re.search(r"foregroundNoti=Notification\(channel=([^\s)]+)", line)
            if ch:
                current.foreground_channel = ch.group(1)
    return records


def service_running(records: list[ServiceRecord], component: str) -> ServiceRecord | None:
    """The record of component (full form ``pkg/pkg.Class``), or None."""
    for r in records:
        if r.component == component:
            return r
    return None


# ── Jobs (dumpsys jobscheduler) ──────────────────────────────────────────

_JOB_RE = re.compile(r"^\s*JOB #u\d+a?\d*/(?:[^/\s:]+/)?(\d+):\s+\S+\s+(\S+)")


def registered_jobs(text: str) -> list[tuple[int, str]]:
    """(job id, component) of every ``JOB #u…/ID: hash pkg/Class`` line: the registered jobs.

    The history lines (``START: #u…/ID``) do not start with ``JOB`` and
    are left out.
    """
    jobs = []
    for line in text.splitlines():
        m = _JOB_RE.match(line)
        if m:
            jobs.append((int(m.group(1)), m.group(2)))
    return jobs


def job_registered(text: str, package: str, job_id: int) -> bool:
    """Whether package has the job job_id registered (pending or running)."""
    return any(jid == job_id and comp.startswith(package + "/") for jid, comp in registered_jobs(text))


def job_run_started(output: str) -> bool:
    """Whether ``cmd jobscheduler run -f`` says it started the job (``Running job``)."""
    return "Running job" in output


# ── Other one-liners ─────────────────────────────────────────────────────


def notifications_permission(package_dump: str) -> bool | None:
    """POST_NOTIFICATIONS of ``dumpsys package``: True or False when listed, None when absent (Android < 13)."""
    m = re.search(r"android\.permission\.POST_NOTIFICATIONS: granted=(true|false)", package_dump)
    return None if m is None else m.group(1) == "true"


def battery_exempt(whitelist: str, package: str) -> bool:
    """Whether ``dumpsys deviceidle whitelist`` lists package (``user,pkg,uid`` or ``system,pkg,uid``)."""
    return any(
        len(parts) >= 2 and parts[1] == package for parts in (ln.strip().split(",") for ln in whitelist.splitlines())
    )


def plugged(battery_dump: str) -> bool:
    """Whether ``dumpsys battery`` reports any power source (AC, USB, wireless or dock)."""
    return bool(re.search(r"^\s*(AC|USB|Wireless|Dock) powered: true\s*$", battery_dump, re.MULTILINE))
