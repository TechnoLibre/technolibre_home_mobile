"""Chat notifications with the app closed: levels, actions, lock screen, summary, permanent service.

A second Odoo user (the peer) posts, from the PC over JSON-RPC, in a
conversation with the phone's user; the app, sent to the background with
HOME (never force-stopped), must notify it, and what the phone does from
the notification is checked on the server with the phone user's own
JSON-RPC session. Every check sets what it needs and starts from there:
one may fail or be skipped alone.

Checks:

- ``niveau4``, ``niveau1``, ``niveau2``, ``niveau3``, ``niveau5`` (in
  that order): the level chosen in Options › Notifications du
  clavardage; job 4823 and ChatPushService as the level wants them; a
  message notified within the level's time (levels 3 and 4: after
  ``cmd jobscheduler run -f ca.erplibre.home 4823``), none at level 5.
  Level 4 polls only an ntfy last polled an hour ago or more, and every
  run at level 3 records a poll: level 4 goes first, and its message is
  posted at level 5 before level 4 is chosen, since leaving level 1 or 2
  for 4 polls at once. An ntfy polled in the previous hour all the same
  (the phone at level 3, a second run of the scenario) draws nothing on
  the forced run: the check is skipped unless UIA_CHAT_WAIT_HOURLY=1,
  which forces the job every 5 minutes for up to 65 minutes;
- ``service_permanent``: level 1 runs ChatPushService in the foreground
  under its own notification (9103 on its own channel
  erplibre_chat_realtime) and that notification shows; level 3 runs no
  ChatPushService and the notification is gone. The SMS gateway's
  notification (9101 on erplibre_sms_gateway), shown when the gateway
  runs, is logged and otherwise ignored: it never stands for the chat
  service's;
- ``action_repondre``, ``action_pouce``, ``action_marquer_lu``,
  ``action_muet``: the button tapped in the shade
  (``cmd statusbar expand-notifications``), its effect read on the
  server: the reply posted once, the 👍 added once, the conversation read
  up to the message, muted for about an hour;
- ``masque_quand_verrouille``: with « Masqué quand verrouillé », the
  notification is PRIVATE with a lock-screen version « Nouveau message —
  <server> » where Android hides sensitive content, SECRET otherwise, and
  its lock-screen version never holds the message. The proof is that
  version, read in ``dumpsys notification``: the screen is never locked,
  since a phone without PIN, pattern nor password (the only one the test
  could unlock) is never in SystemUI's public mode and shows every
  notification in full, whatever its visibility;
- ``sommaire_sans_ntfy``: an account without ntfy, level 3, forced run:
  one summary « n nouveaux messages — <server> » counted as the app counts
  Odoo's unread counters, and nothing marked read on the server.

Prerequisites, not done by the test: the app holds an application for
UIA_CHAT_SERVER (Odoo 18) logged in as UIA_SELF_LOGIN; ntfy set for that
account in Options › Notifications du clavardage (except for the summary,
which needs an account without it: run again with UIA_CHAT_SERVER naming
one); notifications allowed for the app; for levels 1 and 2 the battery
exemption granted (choose level 1 once by hand and accept); no browser
of the phone's user open on the server (or « Sonner tout de suite »); the
account's lock-screen choice not « Jamais affiché »; a lock screen
without PIN, pattern nor password, which the test wakes and dismisses
before each step that taps, or else the screen kept on while plugged in
(``adb shell settings put global stay_on_while_plugged_in 7``, put back
to its value after the run): the waits outlast the screen timeout.

Server writes:

- the peer posts one message ``uia-…`` per check in the conversation
  (``/mail/message/post``), kept;
- the peer calls ``discuss.channel.channel_get`` when no direct chat with
  the phone's user exists and UIA_CHAT_CHANNEL is unset, which creates it;
- the phone, through the notification: a reply ``uia-reply-…`` (kept), a
  👍, the conversation marked read up to the message, a mute of one hour;
- the PC as the phone's user, to undo: the 👍 removed
  (``/mail/message/reaction`` remove), the mute lifted
  (``/discuss/settings/mute`` minutes 0). A removal that fails leaves a
  MANUAL line naming the message or the conversation.

Reads as the phone's user mark nothing read: the 👍 is counted in the
Store of ``/discuss/channel/messages`` called with ``around`` (the model
``mail.message.reaction`` is readable by base.group_system only).

Restored: the level read when the scenario started, the lock-screen
choice, the 👍, the mute, the shade. Not restored:
the messages, and the read state that « Marquer lu » set. The mute check
is skipped when the conversation is already muted, since its end date
could not be put back. The level and the lock-screen choice are read off
the dump, else from the WebView's DOM (webview.choice_index) on a
WebView that exposes no checked state; a MANUAL line asks to put the
level back by hand only when neither source answers.
"""

from __future__ import annotations

import time

from uia import chat, notifications
from uia.config import chat_config
from uia.errors import ScenarioSkipped, UiError, UiTimeout
from uia.odoo import (
    OdooClient,
    OdooError,
    global_mute_of,
    message_id_of,
    odoo_datetime_epoch,
    reaction_count_of,
    self_partner_of,
    unread_summary,
)

NAME = "chat_push"
TITLE = "Notifications du clavardage app fermée / Chat notifications, app closed"

CHANNEL_MODEL = "discuss.channel"
MEMBER_FIELDS = ["id", "seen_message_id", "message_unread_counter", "mute_until_dt"]
SERVER_TIMEOUT = 60  # seconds for an action's effect to reach the server
SETTLE = 10  # seconds after which a once-only effect is counted again
HOURLY_WAIT = 65 * 60
HOURLY_EVERY = 5 * 60
#: Level 4 first: any run at level 3 (or at 2 off Wi-Fi and unplugged)
#: records a poll, and level 4 polls only an ntfy last polled an hour ago.
LEVEL_ORDER = (4, 1, 2, 3, 5)


def _many2one_id(value) -> int:
    if isinstance(value, list) and value:
        return int(value[0])
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    return 0


class ChatRun:
    """The state the checks share: configuration, the two Odoo sessions, the conversation, the app's settings.

    Everything is read once, lazily; a check calls ready() first, which
    raises ScenarioSkipped naming the key or the setup that is missing.
    """

    def __init__(self, ctx):
        self.ctx = ctx
        self.d = ctx.device
        self.counter = 0
        self.cfg = None
        self.self_client: OdooClient | None = None
        self.peer_client: OdooClient | None = None
        self.self_partner = 0
        self.peer_partner = 0
        self.channel_id = 0
        self.candidates: list[str] = []
        self.card_label = ""
        self.has_ntfy: bool | None = None
        self.realtime: bool | None = None
        self.initial_level: int | None = None
        self.current_level: int | None = None
        self.failure: Exception | None = None

    # ── setup ─────────────────────────────────────────────────────────────

    def ready(self, need_ntfy: bool | None = None, need_realtime: bool = False) -> None:
        """Logs in, finds the conversation and reads the account's card, once; then checks the needs.

        need_ntfy True skips when the account has no ntfy, False when it
        has one. need_realtime skips on a build without levels 1 and 2 or
        an app without the battery exemption.
        """
        if self.failure is not None:
            raise ScenarioSkipped(f"préparation impossible / setup failed: {self.failure}")
        if self.self_client is None:
            try:
                self._prepare()
            except ScenarioSkipped:
                raise
            except Exception as exc:
                self.failure = exc
                raise
        if need_ntfy is True and not self.has_ntfy:
            raise ScenarioSkipped(
                f"le compte « {self.card_label} » n'a pas de ntfy (Options › {chat.PUSH_TITLE}) / account has no ntfy"
            )
        if need_ntfy is False and self.has_ntfy:
            raise ScenarioSkipped(
                f"le compte « {self.card_label} » a un ntfy : le sommaire vise un compte sans ntfy — relancer avec "
                "UIA_CHAT_SERVER=<serveur d'un compte sans ntfy> / summary needs an account without ntfy"
            )
        if need_realtime:
            if not self.realtime:
                raise ScenarioSkipped(
                    "construction sans service permanent (-PnoChatRealtime) / build without levels 1-2"
                )
            if not chat.battery_exempt(self.d):
                raise ScenarioSkipped(
                    "exemption de batterie absente : choisir le niveau 1 à la main une fois et l'accepter "
                    "/ battery exemption missing: pick level 1 by hand once and accept"
                )

    def _prepare(self) -> None:
        try:
            cfg = chat_config(self.ctx.config)
        except ValueError as exc:
            raise ScenarioSkipped(str(exc)) from None
        if cfg.missing:
            where = self.ctx.config.get("_path") or "private/mobile/uiautomator.env"
            raise ScenarioSkipped(f"{', '.join(cfg.missing)} non défini(s) / not set ({where} ou environnement)")
        self.cfg = cfg
        allowed = chat.notifications_allowed(self.d)
        if allowed is False:
            raise ScenarioSkipped("notifications refusées à l'app (POST_NOTIFICATIONS) / notifications not allowed")
        try:
            self_client = OdooClient(cfg.server, cfg.db, allow_http=cfg.allow_http)
            peer_client = OdooClient(cfg.server, cfg.db, allow_http=cfg.allow_http)
        except ValueError as exc:
            raise ScenarioSkipped(str(exc)) from None
        self_client.login(cfg.self_login, cfg.self_password)
        peer_client.login(cfg.peer_login, cfg.peer_password)
        self.self_partner = self_client.partner_id()
        self.peer_partner = peer_client.partner_id()
        if self.self_partner == self.peer_partner:
            raise ScenarioSkipped("UIA_SELF_LOGIN et UIA_PEER_LOGIN sont le même utilisateur / same user")
        self.self_client, self.peer_client = self_client, peer_client
        self.channel_id = cfg.channel_id or self._direct_chat()
        self.ctx.log(f"conversation / channel #{self.channel_id}")
        self.candidates = [cfg.label] if cfg.label else chat.label_candidates(cfg.server, cfg.db, cfg.self_login)
        nodes = chat.open_push_section(self.d)
        self.realtime = chat.realtime_build(nodes)
        level, from_dom = chat.read_level(self.d, nodes)
        self.initial_level = self.current_level = level
        card, _ = chat.read_card(self.d, self.candidates)
        self.card_label, self.has_ntfy = card.label, card.has_ntfy
        source = " (DOM)" if from_dom and level is not None else ""
        self.ctx.log(
            f"compte / account « {card.label} » — ntfy: {card.ntfy or '?'}, niveau / level "
            f"{level if level else 'illisible / unreadable'}{source}"
        )

    def _direct_chat(self) -> int:
        """The direct chat between the peer and the phone's user; channel_get (which creates it) when none."""
        rows = self.peer_client.call_kw(
            CHANNEL_MODEL,
            "search_read",
            [
                [
                    ["channel_type", "=", "chat"],
                    ["channel_member_ids.partner_id", "=", self.self_partner],
                    ["channel_member_ids.partner_id", "=", self.peer_partner],
                ]
            ],
            {"fields": ["id"], "limit": 1, "order": "id"},
        )
        if rows:
            return int(rows[0]["id"])
        self.ctx.log("aucune conversation directe : channel_get la crée / no direct chat: channel_get creates it")
        result = self.peer_client.call_kw(CHANNEL_MODEL, "channel_get", [], {"partners_to": [self.self_partner]})
        channels = result.get(CHANNEL_MODEL) if isinstance(result, dict) else None
        if isinstance(channels, list) and channels and isinstance(channels[0].get("id"), int):
            return channels[0]["id"]
        if isinstance(result, dict) and isinstance(result.get("id"), int):
            return result["id"]
        raise UiError("channel_get n'a pas rendu de conversation / returned no channel")

    # ── app settings ──────────────────────────────────────────────────────

    def set_level(self, level: int) -> None:
        """Chooses level in the app, then waits until the job and the service match it."""
        chat.open_push_section(self.d)
        chat.tap_level(self.d, level)
        self.current_level = level
        chat.wait_state(self.d, chat.LEVELS[level], timeout=45 if chat.LEVELS[level].service else 30)
        self.ctx.log(f"niveau / level {level}: {chat.LEVEL_LABELS[level]}")

    def ensure_level(self, level: int) -> None:
        if self.current_level != level:
            self.set_level(level)
        else:
            chat.wait_state(self.d, chat.LEVELS[level])

    def fast_level(self) -> int:
        """Level 1 where it is available and exempt (notifies at once), else 3 (forced run)."""
        return 1 if self.realtime and chat.battery_exempt(self.d) else 3

    # ── server ────────────────────────────────────────────────────────────

    def unique(self, prefix: str) -> str:
        """An ASCII text unique to the run: prefix, time, counter (typable, searchable)."""
        self.counter += 1
        return f"uia-{prefix}-{time.strftime('%H%M%S')}-{self.counter}"

    def post_from_peer(self, text: str) -> int:
        """The peer posts text in the conversation; returns the message id."""
        result = self.peer_client.route(
            "/mail/message/post",
            {
                "thread_model": CHANNEL_MODEL,
                "thread_id": self.channel_id,
                "post_data": {"body": text, "message_type": "comment", "subtype_xmlid": "mail.mt_comment"},
            },
        )
        mid = message_id_of(result)
        if mid is None:
            raise UiError("le message du pair n'a pas d'id / peer post returned no id")
        self.ctx.log(f"pair / peer → #{self.channel_id}: « {text} » (message {mid})")
        return mid

    def member(self) -> dict:
        """The phone user's membership row of the conversation (read as that user, nothing marked read)."""
        rows = self.self_client.call_kw(
            "discuss.channel.member",
            "search_read",
            [[["channel_id", "=", self.channel_id], ["partner_id", "=", self.self_partner]]],
            {"fields": MEMBER_FIELDS, "limit": 1},
        )
        if not rows:
            raise UiError(f"l'utilisateur n'est pas membre de / not a member of #{self.channel_id}")
        return rows[0]

    def own_messages(self, token: str) -> int:
        return self.self_client.call_kw(
            "mail.message",
            "search_count",
            [
                [
                    ["model", "=", CHANNEL_MODEL],
                    ["res_id", "=", self.channel_id],
                    ["author_id", "=", self.self_partner],
                    ["body", "ilike", token],
                ]
            ],
        )

    def own_thumbs(self, message_id: int) -> int:
        """The phone user's 👍 on message_id, read from the conversation's messages as that user.

        ``mail.message.reaction`` is readable by base.group_system only, so
        the count comes from the Store of ``/discuss/channel/messages``. With
        ``around`` the route marks nothing done; it fetches ``limit // 2``
        messages on each side, and a limit of 0 means no limit, hence 2.
        """
        result = self.self_client.route(
            "/discuss/channel/messages", {"channel_id": self.channel_id, "around": message_id, "limit": 2}
        )
        return reaction_count_of(result, message_id, chat.ACTION_REACT, self.self_partner)

    def remove_thumb(self, message_id: int) -> None:
        """Removes the phone user's 👍; the route does nothing when there is none."""
        self.self_client.route(
            "/mail/message/reaction", {"message_id": message_id, "content": chat.ACTION_REACT, "action": "remove"}
        )

    def undo_thumb(self, message_id: int) -> None:
        """remove_thumb that never raises: a failure leaves a MANUAL line naming the message."""
        try:
            self.remove_thumb(message_id)
            self.ctx.log("👍 retiré / removed")
        except OdooError as exc:
            self.ctx.manual(
                f"retirer le 👍 du message {message_id} (conversation #{self.channel_id}) "
                f"/ remove the 👍 by hand: {exc}"
            )

    def unmute(self) -> None:
        self.self_client.route("/discuss/settings/mute", {"minutes": 0, "channel_id": self.channel_id})

    # ── delivery ──────────────────────────────────────────────────────────

    def deliver(self, prefix: str) -> tuple[str, int, notifications.NotificationRecord]:
        """At the fast level, app in the background: the peer posts, the notification appears; (text, id, record)."""
        level = self.fast_level()
        self.ensure_level(level)
        chat.home(self.d)
        text = self.unique(prefix)
        mid = self.post_from_peer(text)
        spec = chat.LEVELS[level]
        if spec.force_job:
            chat.run_job(self.d)
        record = chat.wait_notification(self.d, text, spec.timeout)
        self.ctx.log(f"notifiée / notified: {record.short()}")
        return text, mid, record

    def shade_actions(self, text: str, timeout: float = 30) -> dict:
        """Opens the shade until the row showing text offers its buttons; returns them by label.

        The screen is woken and unlocked before each look (chat.ensure_screen):
        the delivery leaves it idle long enough to go off.
        """
        deadline = time.monotonic() + timeout
        last: list[str] = []
        while True:
            chat.ensure_screen(self.d)
            chat.expand_shade(self.d)
            nodes = self.d.dump()
            row = chat.notification_row(nodes, text)
            actions = chat.row_actions(row) if row else {}
            if actions:
                return actions
            button = chat.expand_button(row) if row else None
            if button is not None:
                self.d.tap(button)
                time.sleep(1.0)
            last = sorted(actions)
            if time.monotonic() >= deadline:
                where = "ligne trouvée sans boutons / row without buttons" if row else "ligne absente / row not shown"
                raise UiTimeout(f"volet / shade: {where} pour / for {text!r} {last}")
            time.sleep(1.0)


def _wait_server(what: str, probe, ok, timeout: float = SERVER_TIMEOUT):
    """Calls probe() until ok(value); returns the value, raises UiTimeout with the last one."""
    deadline = time.monotonic() + timeout
    while True:
        value = probe()
        if ok(value):
            return value
        if time.monotonic() >= deadline:
            raise UiTimeout(f"{what}: lu / read {value!r} après {timeout:.0f}s")
        time.sleep(3)


# ── Levels ───────────────────────────────────────────────────────────────


def check_level(run: ChatRun, level: int) -> None:
    spec = chat.LEVELS[level]
    run.ready(need_ntfy=True if spec.notifies else None, need_realtime=spec.service)
    d = run.d
    text = run.unique(f"L{level}")
    if level == 4:
        # Moving from level 1 or 2 straight to 4 polls at once and closes the
        # hourly gate before the message exists: the message is posted at
        # level 5, which runs nothing, and the first level-4 run reads it.
        run.set_level(5)
        chat.home(d)
        run.post_from_peer(text)
        run.set_level(4)
        chat.home(d)
    else:
        run.set_level(level)
        chat.home(d)
        run.post_from_peer(text)
    if not spec.notifies:
        chat.assert_no_notification(d, text, spec.timeout)
        if chat.job_registered(d):
            raise UiError(f"niveau 5 : job {chat.JOB_ID} encore présent / still registered")
        run.ctx.log(f"aucune notification en / none in {spec.timeout:.0f}s")
        return
    if level == 2:
        run.ctx.log(
            f"branché / plugged: {chat.is_plugged(d)} (temps réel attendu / realtime expected when plugged or on Wi-Fi)"
        )
    if spec.force_job:
        chat.run_job(d)
    try:
        record = chat.wait_notification(d, text, spec.timeout)
    except UiTimeout:
        if level == 2:
            run.ctx.log("pas de temps réel : run forcé (hors Wi-Fi et débranché ?) / no realtime: forcing a run")
            chat.run_job(d)
            record = chat.wait_notification(d, text, chat.LEVELS[3].timeout)
        elif level == 4:
            record = _hourly(run, text)
        else:
            raise
    if not record.channel.startswith("chat."):
        raise UiError(f"canal inattendu / unexpected channel: {record.short()}")
    run.ctx.log(f"notifiée / notified: {record.short()}")


def _hourly(run: ChatRun, text: str) -> notifications.NotificationRecord:
    """Level 4 after a forced run drew nothing: the hourly poll was not due yet."""
    if not run.cfg.wait_hourly:
        raise ScenarioSkipped(
            "niveau 4 : ntfy relevé dans l'heure (niveau 3, run forcé, scénario relancé), le run forcé "
            "ne relève pas (UIA_CHAT_WAIT_HOURLY=1 pour attendre jusqu'à 65 min) / ntfy polled in the last hour"
        )
    deadline = time.monotonic() + HOURLY_WAIT
    while time.monotonic() < deadline:
        run.ctx.log("niveau 4 : attente du relevé horaire / waiting for the hourly poll")
        time.sleep(HOURLY_EVERY)
        chat.run_job(run.d)
        found = notifications.showing(chat.chat_records(chat.app_notifications(run.d)), text)
        if found:
            return found[0]
    raise UiTimeout(f"niveau 4 : rien en / nothing in {HOURLY_WAIT // 60} min")


def check_permanent_service(run: ChatRun) -> None:
    run.ready(need_realtime=True)
    d = run.d
    run.set_level(1)
    service = chat.chat_service(d)
    if service is None or not service.foreground:
        raise UiError(f"niveau 1 : ChatPushService pas au premier plan / not in the foreground: {service}")
    if service.foreground_id not in (None, chat.REALTIME_ID):
        raise UiError(
            f"niveau 1 : ChatPushService au premier plan sous l'id / in the foreground under id {service.foreground_id}"
            f", attendu / expected {chat.REALTIME_ID}"
        )
    if service.foreground_channel and service.foreground_channel != chat.REALTIME_CHANNEL:
        raise UiError(
            f"niveau 1 : ChatPushService sur le canal / on channel {service.foreground_channel}"
            f", attendu / expected {chat.REALTIME_CHANNEL}"
        )
    notice = chat.wait_realtime_notification(d, present=True)
    run.ctx.log(f"niveau 1 : {notice.short()} — « {notice.title} » « {notice.text} »")
    if notice.title and notice.title != chat.REALTIME_TITLE:
        run.ctx.log(f"INFO: titre / title « {notice.title} », attendu / expected « {chat.REALTIME_TITLE} »")
    if notice.text and not any(line in notice.text for line in chat.REALTIME_LINES):
        run.ctx.log("INFO: texte de la notification temps réel sans état d'écoute / no listening state in its text")
    _log_sms_gateway(run, "niveau 1")
    run.set_level(3)
    if chat.chat_service(d) is not None:
        raise UiError("niveau 3 : ChatPushService tourne encore / still running")
    chat.wait_realtime_notification(d, present=False)
    run.ctx.log("niveau 3 : pas de ChatPushService, notification temps réel retirée / realtime notification removed")
    _log_sms_gateway(run, "niveau 3")


def _log_sms_gateway(run: ChatRun, step: str) -> None:
    """Logs the SMS gateway's notification when it shows; it is no part of the check."""
    sms = chat.sms_gateway_notification(chat.app_notifications(run.d))
    if sms is not None:
        run.ctx.log(
            f"{step} : notification de la passerelle SMS ignorée / SMS gateway notification ignored ({sms.short()})"
        )


# ── Actions ──────────────────────────────────────────────────────────────


def check_reply(run: ChatRun) -> None:
    run.ready(need_ntfy=True)
    d = run.d
    text, _, _ = run.deliver("rep")
    reply = run.unique("reply")
    try:
        actions = run.shade_actions(text)
        d.tap(actions[chat.ACTION_REPLY])
        field, send = None, None
        deadline = time.monotonic() + 10
        while field is None and time.monotonic() < deadline:
            field, send = chat.remote_input(d.dump())
            time.sleep(0.5)
        if field is None:
            raise UiError("champ de réponse du volet introuvable / reply field not shown")
        d.type_checked(reply, chat.reply_field)
        send = chat.remote_input(d.dump())[1] or send
        if send is not None:
            d.tap(send)
        else:
            d.keyevent(66)
    finally:
        chat.collapse_shade(d)
    _wait_server("réponse / reply", lambda: run.own_messages(reply), lambda n: n >= 1)
    time.sleep(SETTLE)
    count = run.own_messages(reply)
    if count != 1:
        raise UiError(f"réponse postée {count} fois / reply posted {count} times")
    run.ctx.log(f"réponse « {reply} » postée une fois / posted once")


def check_react(run: ChatRun) -> None:
    run.ready(need_ntfy=True)
    d = run.d
    text, mid, _ = run.deliver("thumb")
    tapped = False
    try:
        actions = run.shade_actions(text)
        if chat.ACTION_REACT not in actions:
            raise ScenarioSkipped(
                f"« {chat.ACTION_REACT} » non proposé (module erplibre_mobile_chat < 1.5) "
                f"/ not offered: {sorted(actions)}"
            )
        tapped = True
        d.tap(actions[chat.ACTION_REACT])
        chat.collapse_shade(d)
        _wait_server("👍", lambda: run.own_thumbs(mid), lambda n: n >= 1)
        time.sleep(SETTLE)
        count = run.own_thumbs(mid)
        if count != 1:
            raise UiError(f"👍 compté {count} fois / counted {count} times")
        run.ctx.log(f"👍 sur le message / on message {mid}, une fois / once")
    finally:
        chat.collapse_shade(d)
        if tapped:
            run.undo_thumb(mid)


def check_mark_read(run: ChatRun) -> None:
    run.ready(need_ntfy=True)
    d = run.d
    text, mid, _ = run.deliver("read")
    before = run.member()
    if _many2one_id(before.get("seen_message_id")) >= mid:
        raise UiError("message déjà lu avant l'action / already read before the action (navigateur ouvert ?)")
    try:
        d.tap(run.shade_actions(text)[chat.ACTION_MARK_READ])
    finally:
        chat.collapse_shade(d)
    after = _wait_server(
        "lu / read",
        run.member,
        lambda m: _many2one_id(m.get("seen_message_id")) >= mid and not m.get("message_unread_counter"),
    )
    run.ctx.log(f"lu jusqu'à / read up to {_many2one_id(after.get('seen_message_id'))}, non lus / unread 0")


def check_mute(run: ChatRun) -> None:
    run.ready(need_ntfy=True)
    d = run.d
    if odoo_datetime_epoch(run.member().get("mute_until_dt")) is not None:
        raise ScenarioSkipped("conversation déjà en sourdine : sa date ne pourrait être remise / already muted")
    text, mid, _ = run.deliver("mute")
    reacted = False
    muted_at = time.time()
    try:
        actions = run.shade_actions(text)
        if chat.ACTION_MUTE not in actions and chat.ACTION_REACT in actions:
            # « Muet 1 h » takes the third place once the 👍 is sent (ChatNotifier.withoutReact)
            reacted = True  # before the tap: the removal is harmless when nothing was sent
            d.tap(actions[chat.ACTION_REACT])
            deadline = time.monotonic() + 45
            while chat.ACTION_MUTE not in actions and time.monotonic() < deadline:
                time.sleep(3)
                actions = run.shade_actions(text)
        if chat.ACTION_MUTE not in actions:
            raise UiError(f"« {chat.ACTION_MUTE} » non proposé / not offered: {sorted(actions)}")
        muted_at = time.time()
        d.tap(actions[chat.ACTION_MUTE])
        chat.collapse_shade(d)
        member = _wait_server(
            "sourdine / mute",
            run.member,
            lambda m: odoo_datetime_epoch(m.get("mute_until_dt")) is not None,
        )
        until = odoo_datetime_epoch(member["mute_until_dt"])
        minutes = (until - muted_at) / 60
        if not 50 <= minutes <= 62:
            raise UiError(f"sourdine de / muted for {minutes:.0f} min, attendu environ 60 / expected about 60")
        run.ctx.log(f"en sourdine jusqu'à / muted until {member['mute_until_dt']} UTC (~{minutes:.0f} min)")
    finally:
        chat.collapse_shade(d)
        try:
            if odoo_datetime_epoch(run.member().get("mute_until_dt")) is not None:
                run.unmute()
                run.ctx.log("sourdine levée / unmuted")
        except (OdooError, UiError) as exc:
            run.ctx.manual(f"lever la sourdine de la conversation #{run.channel_id} / unmute it by hand: {exc}")
        if reacted:
            run.undo_thumb(mid)


# ── Lock screen ──────────────────────────────────────────────────────────


def check_hidden_when_locked(run: ChatRun) -> None:
    run.ready(need_ntfy=True)
    d = run.d
    chat.open_push_section(d)
    card, _ = chat.read_card(d, run.candidates)
    before = chat.read_lock_mode(d, card)
    chat.set_lock_mode(d, run.candidates, "hidden_locked")
    try:
        text, _, record = run.deliver("lock")
        redaction = chat.redaction(d)
        wanted = notifications.expected_visibility(redaction)
        run.ctx.log(f"réglage Android / Android setting: {redaction} → {wanted}; lu / read {record.visibility}")
        if not record.shows(text):
            raise UiError("le message manque à la notification déverrouillée / missing from the unlocked notification")
        if text in record.public_text:
            raise UiError(
                "le message est dans la version écran verrouillé / message in the lock-screen version: "
                + record.short()
            )
        if record.visibility != wanted:
            raise UiError(f"visibilité / visibility {record.visibility or '?'}, attendu / expected {wanted}")
        if wanted == "PRIVATE":
            public_title = chat.NEW_MESSAGE_SERVER.format(server=run.card_label)
            if not record.has_public_version:
                raise UiError("version écran verrouillé absente / no lock-screen version")
            if record.public_text and public_title not in record.public_text:
                raise UiError(
                    f"« {public_title} » absent de la version écran verrouillé / not in the lock-screen version"
                )
    finally:
        if before and before != "hidden_locked":
            chat.open_push_section(d)
            chat.set_lock_mode(d, run.candidates, before)
            run.ctx.log(f"choix d'écran verrouillé remis / lock-screen choice restored: {chat.LOCK_LABELS[before]}")
        elif before is None:
            run.ctx.log(
                "INFO: choix précédent illisible, laissé à « Masqué quand verrouillé » (le défaut) "
                "/ previous choice unreadable, left at the default"
            )


# ── Summary without ntfy ─────────────────────────────────────────────────


def check_summary(run: ChatRun) -> None:
    run.ready(need_ntfy=False)
    d = run.d
    run.ensure_level(3)
    before = run.member()
    chat.home(d)
    text = run.unique("sum")
    run.post_from_peer(text)
    chat.run_job(d)
    deadline = time.monotonic() + chat.LEVELS[3].timeout
    while True:
        info = run.self_client.session_info()
        data = run.self_client.route("/mail/data", {"init_messaging": {}, "channels_as_member": True})
        counted = unread_summary(data, self_partner_of(info), global_mute_of(info), time.time())
        records = chat.app_notifications(d)
        summaries = [
            (r, chat.summary_count(r.title))
            for r in records
            if (r.tag or "").startswith("summary:") and chat.summary_count(r.title)
        ]
        mine = [(r, c) for r, c in summaries if c[1] == run.card_label]
        if len(mine) == 1 and mine[0][1][0] in (counted.total, counted.chat):
            break
        if time.monotonic() >= deadline:
            shown = [r.title for r, _ in summaries] or "aucun / none"
            raise UiTimeout(
                f"sommaire / summary: {shown}, attendu / expected {counted.total} (conversations {counted.chat}) "
                f"— {run.card_label}"
            )
        time.sleep(5)
    if notifications.showing(chat.chat_records(records), text):
        raise UiError("notification de conversation sans ntfy / conversation notification without ntfy")
    after = run.member()
    if _many2one_id(after.get("seen_message_id")) != _many2one_id(before.get("seen_message_id")):
        raise UiError(
            f"lu sur le serveur / marked read on the server: {before.get('seen_message_id')} "
            f"→ {after.get('seen_message_id')}"
        )
    if (after.get("message_unread_counter") or 0) < (before.get("message_unread_counter") or 0) + 1:
        raise UiError(
            f"non lus / unread {before.get('message_unread_counter')} → {after.get('message_unread_counter')}"
        )
    run.ctx.log(f"sommaire / summary « {mine[0][0].title} », rien marqué lu / nothing marked read")


# ── Restore ──────────────────────────────────────────────────────────────


def restore(run: ChatRun) -> None:
    if run.self_client is None:
        raise ScenarioSkipped("rien n'a été changé / nothing changed")
    chat.collapse_shade(run.d)
    if run.initial_level is None:
        run.ctx.manual(
            f"niveau de « {chat.PUSH_TITLE} » illisible au départ, laissé à {run.current_level} : "
            "le remettre à la main "
            "/ initial level unreadable, set it back by hand"
        )
        return
    if run.current_level != run.initial_level:
        run.set_level(run.initial_level)
    run.ctx.log(f"niveau remis / level restored: {chat.LEVEL_LABELS[run.initial_level]}")


def run(ctx) -> None:
    state = ChatRun(ctx)

    def guarded(fn):
        def call():
            try:
                fn(state)
            except OdooError as exc:
                raise AssertionError(f"Odoo: {exc}") from None

        return call

    for level in LEVEL_ORDER:
        ctx.check(f"niveau{level}", guarded(lambda s, lv=level: check_level(s, lv)))
    ctx.check("service_permanent", guarded(check_permanent_service))
    ctx.check("action_repondre", guarded(check_reply))
    ctx.check("action_pouce", guarded(check_react))
    ctx.check("action_marquer_lu", guarded(check_mark_read))
    ctx.check("action_muet", guarded(check_mute))
    ctx.check("masque_quand_verrouille", guarded(check_hidden_when_locked))
    ctx.check("sommaire_sans_ntfy", guarded(check_summary))
    ctx.check("restaurer_niveau", guarded(restore))
