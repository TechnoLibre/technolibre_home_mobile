"""The chat notifications of ERPLibre Home, from the PC: settings screen, shade, adb state.

Labels are the French texts of ``src/i18n/fr.ts`` (branch of the chat),
key in the comment. Native constants come from the Java package
``ca.erplibre.home.chatpush`` of the app:

- every chat notification is posted under the id ``ChatNotifier.ID``
  (0x43485054) with a tag ``chat:<configId>:<channelId>`` on the channel
  ``chat.<12 hex>`` of its server; the summary of an account without ntfy
  under ``summary:<configId>`` on the same channel;
- the foreground notification of ``chatpush.realtime.ChatPushService``
  (levels 1 and 2) is ``RealtimeNotice.ID`` 9103 on its own channel
  ``erplibre_chat_realtime``, titled with the channel's name; the SMS
  gateway holds its own, 9101 on ``erplibre_sms_gateway``, which the chat
  checks never count as the chat service's;
- the periodic run is the JobScheduler job ``ChatPushJob.JOB_ID`` 4823,
  scheduled at levels 1 to 4 and cancelled at level 5. At level 4 a run
  polls an ntfy only when its last poll is 60 minutes old or more
  (PushEngine.POLL_60_MS), and any POLL_15 or POLL_60 run records its
  poll. Leaving levels 1 and 2 for a polling level runs the new level once
  at once (ChatPushRuntime.applyRealtime), which polls; leaving them for
  level 5 runs nothing.

The pure functions (account_cards, notification_row, row_actions,
label_candidates, summary_count) take a dump and return data; the others
drive the phone.
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass
from urllib.parse import urlsplit

from . import app, notifications, webview
from .device import PACKAGE, Device
from .errors import UiError, UiTimeout
from .lang import tr
from .nodes import Node, find_all

# ── Native constants ─────────────────────────────────────────────────────

CHAT_NOTIFICATION_ID = 0x43485054  # ChatNotifier.ID
REALTIME_ID = 9103  # RealtimeNotice.ID
REALTIME_CHANNEL = "erplibre_chat_realtime"  # RealtimeNotice.CHANNEL_ID
SMS_GATEWAY_ID = 9101  # SmsGatewayService.NOTIF_ID
SMS_GATEWAY_CHANNEL = "erplibre_sms_gateway"  # SmsGatewayService.CHANNEL
JOB_ID = 4823  # ChatPushJob.JOB_ID
SERVICE = f"{PACKAGE}/{PACKAGE}.chatpush.realtime.ChatPushService"  # RealtimeHost.SERVICE_CLASS
SYSTEMUI = "com.android.systemui"
KEYCODE_HOME = 3

# ── Labels (src/i18n/fr.ts) ──────────────────────────────────────────────

PUSH_TITLE = "Notifications du clavardage"  # chat.push_title
# The section header: an icon in an aria-hidden span, then the title. The
# accessibility tree drops the hidden icon and keeps the space after it
# (" Notifications du clavardage"); a WebView that keeps the icon shows it
# first. Anything but letters and digits may stand around the title.
PUSH_HEADER_RE = re.compile(rf"^\W*{re.escape(PUSH_TITLE)}\W*$")
LEVEL_GROUP = "Niveau"  # chat.push_level, aria-label of the levels' radiogroup
LOCK_GROUP = "Sur l'écran verrouillé"  # chat.push_lock, aria-label of a card's lock-screen radiogroup
PUSH_UNAVAILABLE = "Les notifications app fermée demandent l'app Android."  # chat.push_unavailable
LEVEL_LABELS = {
    1: "1 · Temps réel",  # chat.push_level_1
    2: "2 · Temps réel sur Wi-Fi ou en charge",  # chat.push_level_2
    3: "3 · Aux 15 minutes",  # chat.push_level_3
    4: "4 · Chaque heure",  # chat.push_level_4
    5: "5 · Désactivé",  # chat.push_level_5
}
NTFY_PREFIX = "ntfy : "  # chat.push_account_ntfy "ntfy : {url}"
NTFY_NONE = "aucun"  # chat.push_ntfy_none
STATUS_HEADING = "État de l'écoute"  # chat.push_status
LOCK_LABELS = {
    "hidden_locked": "Masqué quand verrouillé",  # chat.push_lock_hidden_locked
    "never": "Jamais affiché",  # chat.push_lock_never
    "always": "Toujours affiché",  # chat.push_lock_always
}
ACTION_REPLY = "Répondre"  # chat.push_action_reply
ACTION_MARK_READ = "Marquer lu"  # chat.push_action_mark_read
ACTION_MUTE = "Muet 1 h"  # chat.push_action_mute
ACTION_REACT = "👍"  # chat.push_action_react
ACTION_LABELS = (ACTION_REPLY, ACTION_MARK_READ, ACTION_MUTE, ACTION_REACT)
NEW_MESSAGE = "Nouveau message"  # chat.push_new_message
NEW_MESSAGE_SERVER = "Nouveau message — {server}"  # chat.push_new_message_server
# chat.push_summary_one "1 nouveau message — {server}", chat.push_summary "{n} nouveaux messages — {server}"
SUMMARY_RE = re.compile(r"^(?:(1) nouveau message|(\d+) nouveaux messages) — (.+)$")
REALTIME_TITLE = "Clavardage en temps réel"  # chat.push_channel_realtime, title of the realtime notification
# chat.push_permanent_listening_one, chat.push_permanent_listening, …_waiting, …_polling
REALTIME_LINES = (
    "À l'écoute d'un serveur",
    "À l'écoute de ",
    "En attente du réseau",
    "Vérification toutes les 15 minutes",
)


# ── Levels ───────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class LevelSpec:
    """What a level does, as the checks assert it (PushLevelPolicy.resolve, ChatPushJob.apply).

    service: ChatPushService runs; job: job 4823 is registered;
    force_job: the check runs the job by hand instead of waiting for it;
    timeout: seconds allowed for the notification to appear, or, when
    notifies is False, the silence window during which none may appear.
    """

    level: int
    service: bool
    job: bool
    force_job: bool
    notifies: bool
    timeout: float

    @property
    def label(self) -> str:
        return LEVEL_LABELS[self.level]


LEVELS = {
    1: LevelSpec(1, service=True, job=True, force_job=False, notifies=True, timeout=60),
    2: LevelSpec(2, service=True, job=True, force_job=False, notifies=True, timeout=60),
    3: LevelSpec(3, service=False, job=True, force_job=True, notifies=True, timeout=90),
    4: LevelSpec(4, service=False, job=True, force_job=True, notifies=True, timeout=90),
    5: LevelSpec(5, service=False, job=False, force_job=False, notifies=False, timeout=45),
}


# ── Account label (src/services/chat/chatSources.ts, sourceLabels) ───────


def label_host(url: str) -> str:
    """The host of url as the app's hostOf reads it (URL.host): lower case, with
    its port unless it is the scheme's default, an IPv6 address in brackets;
    "" when url has no host."""
    parts = urlsplit(url.strip())
    host = (parts.hostname or "").lower()
    if not host:
        return ""
    if ":" in host:
        host = f"[{host}]"
    try:
        port = parts.port
    except ValueError:
        return ""
    default = {"http": 80, "https": 443}.get(parts.scheme.lower())
    return host if port is None or port == default else f"{host}:{port}"


def label_candidates(url: str, db: str = "", login: str = "") -> list[str]:
    """The names the app may give the account of url, from the shortest.

    sourceLabels starts with the first DNS label of the host (port
    included, so "192.0.2.10:8069" gives "192") and widens a name two
    accounts share: the host, then host/database, then "label · user".
    """
    host = label_host(url)
    if not host:
        return []
    first = host.split(".")[0]
    out = [first, host]
    if db:
        out.append(f"{host}/{db}")
    if login:
        out.append(f"{first} · {login}")
    return list(dict.fromkeys(out))


# ── The notification options (OptionsChatNotificationsComponent) ─────────


@dataclass
class AccountCard:
    """One account's card in Options › Notifications du clavardage, read off a dump."""

    label: str
    ntfy: str
    label_node: Node
    lock_nodes: dict[str, Node]

    @property
    def has_ntfy(self) -> bool:
        return self.ntfy not in ("", NTFY_NONE)

    @property
    def lock_mode(self) -> str | None:
        """The lock-screen choice whose chip reads checked, None when the WebView exposes no state."""
        checked = [mode for mode, node in self.lock_nodes.items() if node.checkable and node.checked]
        return checked[0] if len(checked) == 1 else None


def account_cards(nodes: list[Node]) -> list[AccountCard]:
    """The account cards of the section, in order.

    A card is anchored on its « ntfy : … » line; its name is the closest
    text before it (the card's heading). Its lock-screen chips are the
    nodes reading a LOCK_LABELS text from there to the next card's
    heading, or to « État de l'écoute ».
    """
    anchors = [i for i, n in enumerate(nodes) if n.text.startswith(NTFY_PREFIX)]
    headings = []
    for i in anchors:
        j = i - 1
        while j >= 0 and not nodes[j].text.strip():
            j -= 1
        headings.append(j if j >= 0 else i)
    status = [i for i, n in enumerate(nodes) if n.text == STATUS_HEADING]
    cards = []
    for k, i in enumerate(anchors):
        end = headings[k + 1] if k + 1 < len(anchors) else (status[-1] if status and status[-1] > i else len(nodes))
        locks: dict[str, Node] = {}
        for n in nodes[i:end]:
            for mode, label in LOCK_LABELS.items():
                if n.label == label and mode not in locks:
                    locks[mode] = n
        heading = nodes[headings[k]]
        cards.append(AccountCard(heading.text.strip(), nodes[i].text[len(NTFY_PREFIX) :].strip(), heading, locks))
    return cards


def find_card(cards: list[AccountCard], candidates: list[str]) -> AccountCard | None:
    """The card named by the first candidate that names exactly one card, or None."""
    for name in candidates:
        found = [c for c in cards if c.label == name]
        if len(found) == 1:
            return found[0]
    return None


def _checkable_owner(nodes: list[Node], node: Node) -> Node | None:
    """node itself when checkable, else its closest checkable ancestor (a radio whose text is in its children)."""
    if node.checkable:
        return node
    depth = node.depth
    for n in reversed(nodes[: node.index]):
        if n.depth < depth:
            if n.checkable:
                return n
            depth = n.depth
    return None


def checked_level(nodes: list[Node]) -> int | None:
    """The level whose radio reads checked, None when none or several do (state not exposed)."""
    checked = []
    for level, label in LEVEL_LABELS.items():
        for n in nodes:
            owner = _checkable_owner(nodes, n) if n.label.startswith(label) else None
            if owner is not None and owner.checked:
                checked.append(level)
                break
    return checked[0] if len(checked) == 1 else None


def read_level(d: Device, nodes: list[Node]) -> tuple[int | None, bool]:
    """(level, from_dom): the checked level as uiautomator reads it in nodes, else as the DOM holds it.

    from_dom is True when the dump exposes no checked radio and the level
    is the one webview.choice_index() reads in the « Niveau » radiogroup.
    level is None when neither source answers.
    """
    level = checked_level(nodes)
    if level is not None:
        return level, False
    order = sorted(LEVEL_LABELS)
    index = webview.choice_index(d, LEVEL_GROUP, [LEVEL_LABELS[lv] for lv in order])
    return (order[index] if index is not None else None), True


def read_lock_mode(d: Device, card: AccountCard) -> str | None:
    """The card's lock-screen choice: card.lock_mode, else the one the DOM holds for the card's section.

    The radiogroup repeats in every card: the DOM read is scoped to the
    <section> whose heading reads card.label. None when neither source
    answers.
    """
    if card.lock_mode is not None:
        return card.lock_mode
    modes = list(LOCK_LABELS)
    index = webview.choice_index(d, LOCK_GROUP, [LOCK_LABELS[m] for m in modes], scope=card.label)
    return modes[index] if index is not None else None


def _level_regex(level: int) -> re.Pattern[str]:
    return re.compile("^" + re.escape(LEVEL_LABELS[level]))


def ensure_screen(d: Device) -> None:
    """Wakes the screen and dismisses a lock screen without code; raises UiError when it stays off or locked.

    A check leaves the app in the background with no input for up to 90 s
    (65 min with UIA_CHAT_WAIT_HOURLY), past the usual screen timeout: the
    screen goes off and the lock screen comes back. Every step that taps
    (Options, the shade) calls this first, so a timeout fails on its own
    cause instead of as a tap on a dark screen; the shade's actions need
    the phone unlocked as well. A PIN, pattern or password stays: the
    person unlocks the phone, or sets ``adb shell settings put global
    stay_on_while_plugged_in 7`` for the run.
    """
    if not d.wake_and_unlock():
        raise UiError(
            tr(
                "écran éteint ou verrouillé par un code : le déverrouiller (ou stay_on_while_plugged_in)",
                "screen off or locked with a code: unlock it (or stay_on_while_plugged_in)",
            )
        )


def open_push_section(d: Device) -> list[Node]:
    """Opens Options › Notifications du clavardage; returns a dump showing its level list.

    The screen is woken first (ensure_screen). The section is folded when
    Options opens: its header is tapped once, and once more if the levels
    still do not show (it was open). Raises UiError when the app says the
    build has no closed-app notifications.
    """
    ensure_screen(d)
    app.reset_to_home(d)
    d.tap(d.wait_for(timeout=10, text=app.NAV_OPTIONS, class_name="TextView"))
    for _ in range(2):
        app.tap_in_view(d, regex=PUSH_HEADER_RE)
        time.sleep(1.0)
        for _ in range(4):
            nodes = d.dump()
            if find_all(nodes, text=PUSH_UNAVAILABLE):
                raise UiError(f"« {PUSH_UNAVAILABLE} »")
            if find_all(nodes, regex=_level_regex(3)):
                return nodes
            d.swipe_up()
            time.sleep(0.5)
        app.reset_to_home(d)
        d.tap(d.wait_for(timeout=10, text=app.NAV_OPTIONS, class_name="TextView"))
    raise UiError(
        tr(
            "niveaux introuvables dans « Notifications du clavardage »",
            "levels not shown in « Notifications du clavardage »",
        )
    )


def realtime_build(nodes: list[Node]) -> bool:
    """Whether the section offers levels 1 and 2 (a build with the permanent service)."""
    return bool(find_all(nodes, regex=_level_regex(1)))


def tap_level(d: Device, level: int) -> None:
    """Taps the radio of level in the open section."""
    app.tap_in_view(d, regex=_level_regex(level))


def read_card(d: Device, candidates: list[str], max_swipes: int = 10) -> tuple[AccountCard, list[Node]]:
    """Scrolls the open section until the card named by candidates and its lock chips show.

    Returns the card and the dump it was read on; raises UiError naming
    the cards seen when none matches.
    """
    seen: list[str] = []
    width, height = d.screen_size()
    for _ in range(max_swipes + 1):
        nodes = d.dump()
        cards = account_cards(nodes)
        seen = sorted(set(seen) | {c.label for c in cards})
        card = find_card(cards, candidates)
        if card is not None and len(card.lock_nodes) == len(LOCK_LABELS):
            bottom = app.safe_bottom(d, nodes) - 10
            if all(0 < n.center[1] < bottom for n in card.lock_nodes.values()):
                return card, nodes
        d.shell("input", "swipe", str(width // 2), str(height * 6 // 10), str(width // 2), str(height * 4 // 10), "400")
        time.sleep(0.6)
    shown = seen or tr("aucun", "none")
    raise UiError(
        tr(f"compte introuvable : {candidates} (vus : {shown})", f"account not found: {candidates} (seen: {shown})")
    )


def set_lock_mode(d: Device, candidates: list[str], mode: str) -> None:
    """Taps the lock-screen choice mode of the account's card (section open)."""
    card, _ = read_card(d, candidates)
    d.tap(card.lock_nodes[mode])
    time.sleep(1.5)


# ── The notification shade (SystemUI, read by uiautomator) ───────────────


def _descendants(nodes: list[Node], parent: Node) -> list[Node]:
    out = []
    for n in nodes[parent.index + 1 :]:
        if n.depth <= parent.depth:
            break
        out.append(n)
    return out


def notification_row(nodes: list[Node], needle: str) -> list[Node]:
    """The nodes of the shade row whose text holds needle: the row itself first, then its content.

    The row is the closest ancestor whose resource-id ends with
    ``expandableNotificationRow``; without one, the closest ancestor that
    also holds an action button. [] when needle is not on screen.
    """
    hits = [n for n in nodes if needle in n.text or needle in n.content_desc]
    for hit in hits:
        ancestors = []
        depth = hit.depth
        for n in reversed(nodes[: hit.index]):
            if n.depth < depth:
                ancestors.append(n)
                depth = n.depth
        for a in ancestors:
            if a.resource_id.endswith("expandableNotificationRow"):
                return [a] + _descendants(nodes, a)
        for a in ancestors:
            inside = _descendants(nodes, a)
            if any(n.class_name.endswith("Button") and n.label in ACTION_LABELS for n in inside):
                return [a] + inside
    return []


def row_actions(row: list[Node]) -> dict[str, Node]:
    """The action buttons of a row, by label (ACTION_LABELS only, the first of each)."""
    out: dict[str, Node] = {}
    for n in row[1:]:
        if n.label in ACTION_LABELS and n.label not in out and (n.clickable or n.class_name.endswith("Button")):
            out[n.label] = n
    return out


def expand_button(row: list[Node]) -> Node | None:
    """The row's expand chevron (``android:id/expand_button``), or None."""
    for n in row[1:]:
        if n.resource_id.endswith("expand_button"):
            return n
    return None


def remote_input(nodes: list[Node]) -> tuple[Node | None, Node | None]:
    """(the reply field, its send button) SystemUI shows after « Répondre »; None for what is missing."""
    field = next(
        (
            n
            for n in nodes
            if n.package == SYSTEMUI
            and (n.resource_id.endswith("remote_input_text") or n.class_name.endswith("EditText"))
        ),
        None,
    )
    send = next((n for n in nodes if n.package == SYSTEMUI and n.resource_id.endswith("remote_input_send")), None)
    return field, send


def reply_field(nodes: list[Node]) -> Node | None:
    """The reply field SystemUI shows after « Répondre », or None (see remote_input)."""
    return remote_input(nodes)[0]


def summary_count(title: str) -> tuple[int, str] | None:
    """(n, server) of a summary title « n nouveaux messages — server », None for another text."""
    m = SUMMARY_RE.match(title.strip())
    if not m:
        return None
    return int(m.group(1) or m.group(2)), m.group(3)


# ── adb: what the phone holds ────────────────────────────────────────────


def home(d: Device) -> None:
    """Sends the app to the background (HOME); its process keeps running."""
    d.keyevent(KEYCODE_HOME)
    time.sleep(1.0)


def expand_shade(d: Device) -> None:
    d.shell("cmd", "statusbar", "expand-notifications")
    time.sleep(1.0)


def collapse_shade(d: Device) -> None:
    d.shell("cmd", "statusbar", "collapse", check=False)
    time.sleep(0.5)


def app_notifications(d: Device) -> list[notifications.NotificationRecord]:
    """The app's posted notifications (``dumpsys notification --noredact``)."""
    out = d.shell("dumpsys", "notification", "--noredact", timeout=60)
    return notifications.of_package(notifications.parse_notifications(out), PACKAGE)


def chat_records(records: list[notifications.NotificationRecord]) -> list[notifications.NotificationRecord]:
    """The conversation notifications: id ChatNotifier.ID, tag ``chat:…``."""
    return [r for r in records if r.id == CHAT_NOTIFICATION_ID and (r.tag or "").startswith("chat:")]


def wait_notification(d: Device, needle: str, timeout: float, poll: float = 3.0) -> notifications.NotificationRecord:
    """Reads the app's notifications until a conversation notification shows needle; returns it."""
    deadline = time.monotonic() + timeout
    while True:
        found = notifications.showing(chat_records(app_notifications(d)), needle)
        if found:
            return found[0]
        if time.monotonic() >= deadline:
            raise UiTimeout(
                tr(
                    f"aucune notification avec {needle!r} après {timeout:.0f}s",
                    f"no notification holding {needle!r} after {timeout:.0f}s",
                )
            )
        time.sleep(poll)


def assert_no_notification(d: Device, needle: str, window: float, poll: float = 5.0) -> None:
    """Reads the app's notifications for window seconds; raises UiError as soon as one shows needle."""
    deadline = time.monotonic() + window
    while True:
        found = notifications.showing(app_notifications(d), needle)
        if found:
            raise UiError(
                tr(f"notification inattendue : {found[0].short()}", f"unexpected notification: {found[0].short()}")
            )
        if time.monotonic() >= deadline:
            return
        time.sleep(poll)


def job_registered(d: Device) -> bool:
    """Whether job 4823 is registered (``dumpsys jobscheduler <package>``)."""
    return notifications.job_registered(d.shell("dumpsys", "jobscheduler", PACKAGE, timeout=60), PACKAGE, JOB_ID)


def run_job(d: Device) -> None:
    """Forces job 4823 now (``cmd jobscheduler run -f <package> 4823``), constraints ignored.

    Raises UiError when JobScheduler does not start it (not registered).
    """
    out = d.shell("cmd", "jobscheduler", "run", "-f", PACKAGE, str(JOB_ID), check=False)
    if not notifications.job_run_started(out):
        raise UiError(tr(f"job {JOB_ID} non lancé : {out.strip()[:200]}", f"job {JOB_ID} not run: {out.strip()[:200]}"))


def chat_service(d: Device) -> notifications.ServiceRecord | None:
    """The record of ChatPushService when it runs (``dumpsys activity services <package>``)."""
    out = d.shell("dumpsys", "activity", "services", PACKAGE, timeout=60)
    return notifications.service_running(notifications.parse_services(out), SERVICE)


def realtime_notification(records: list[notifications.NotificationRecord]) -> notifications.NotificationRecord | None:
    """The chat service's foreground notification among the app's records: id 9103 on erplibre_chat_realtime.

    Both the id and the channel must match: the SMS gateway's notification
    (9101 on erplibre_sms_gateway) is never returned.
    """
    for r in records:
        if r.id == REALTIME_ID and r.channel == REALTIME_CHANNEL:
            return r
    return None


def sms_gateway_notification(
    records: list[notifications.NotificationRecord],
) -> notifications.NotificationRecord | None:
    """The SMS gateway's foreground notification (9101 on erplibre_sms_gateway), or None."""
    for r in records:
        if r.id == SMS_GATEWAY_ID and r.channel == SMS_GATEWAY_CHANNEL:
            return r
    return None


def wait_realtime_notification(
    d: Device, present: bool, timeout: float = 15, poll: float = 2.0
) -> notifications.NotificationRecord | None:
    """Reads the app's notifications until the realtime one is shown (present) or gone (not present).

    Returns the record when present, None when gone; raises UiTimeout when
    the state is not reached within timeout seconds.
    """
    deadline = time.monotonic() + timeout
    while True:
        found = realtime_notification(app_notifications(d))
        if (found is not None) == present:
            return found
        if time.monotonic() >= deadline:
            where = f"({REALTIME_ID}, {REALTIME_CHANNEL})"
            if present:
                state = tr("notification temps réel absente", "realtime notification missing")
            else:
                state = tr("notification temps réel toujours affichée", "realtime notification still shown")
            raise UiTimeout(tr(f"{state} {where} après {timeout:.0f} s", f"{state} {where} after {timeout:.0f} s"))
        time.sleep(poll)


def job_word(on: bool) -> str:
    """How a message names the job's state: registered or not."""
    return tr("présent", "registered") if on else "absent"


def service_word(on: bool) -> str:
    """How a message names ChatPushService's state: running or not."""
    return tr("actif", "running") if on else tr("arrêté", "stopped")


def wait_state(d: Device, spec: LevelSpec, timeout: float = 30) -> None:
    """Waits until the job and the service match spec; raises UiTimeout naming what differs."""
    deadline = time.monotonic() + timeout
    while True:
        job = job_registered(d)
        service = chat_service(d) is not None
        if job == spec.job and service == spec.service:
            return
        if time.monotonic() >= deadline:
            raise UiTimeout(
                tr(
                    f"niveau {spec.level} : job {JOB_ID} {job_word(job)} (attendu {job_word(spec.job)}), "
                    f"ChatPushService {service_word(service)} (attendu {service_word(spec.service)})",
                    f"level {spec.level}: job {JOB_ID} {job_word(job)} (expected {job_word(spec.job)}), "
                    f"ChatPushService {service_word(service)} (expected {service_word(spec.service)})",
                )
            )
        time.sleep(2)


def notifications_allowed(d: Device) -> bool | None:
    """POST_NOTIFICATIONS of the app (None on Android < 13, where it is not a permission)."""
    return notifications.notifications_permission(d.shell("dumpsys", "package", PACKAGE, timeout=60))


def battery_exempt(d: Device) -> bool:
    return notifications.battery_exempt(d.shell("dumpsys", "deviceidle", "whitelist", check=False), PACKAGE)


def is_plugged(d: Device) -> bool:
    return notifications.plugged(d.shell("dumpsys", "battery", check=False))


def redaction(d: Device) -> str:
    """The lock-screen redaction of the phone's settings, as the app reads it (notifications.redaction_of)."""
    show = notifications.setting_int(
        d.shell("settings", "get", "secure", "lock_screen_show_notifications", check=False)
    )
    private = notifications.setting_int(
        d.shell("settings", "get", "secure", "lock_screen_allow_private_notifications", check=False)
    )
    return notifications.redaction_of(show, private)
