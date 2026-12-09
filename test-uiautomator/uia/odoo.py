"""A tiny JSON-RPC client of Odoo, for the PC's side of the chat scenarios.

Standard library only (urllib). One OdooClient is one Odoo session: login()
posts ``/web/session/authenticate`` and keeps the ``session_id`` cookie the
answer sets, and every later call sends it back. No cookie jar, and no
redirect is followed: a redirect raises OdooHttpError, so a POST never
turns into a GET somewhere else.

https only: an ``http://`` URL raises ValueError unless allow_http is set
(UIA_ALLOW_HTTP=1), since the password and the session would cross the
network in clear text. Nothing here prints or logs; an exception message
never carries a password, a session id nor a request body.

unread_summary() counts what the app's summary notification counts, from
the answer of ``/mail/data`` (a port of the app's UnreadSummary.java).
"""

from __future__ import annotations

import itertools
import json
import re
import urllib.error
import urllib.request
from calendar import timegm
from dataclasses import dataclass
from time import strptime
from typing import Any
from urllib.parse import urlsplit

from .lang import tr


class OdooError(RuntimeError):
    """Odoo answered with a JSON-RPC error; the message is Odoo's own, its ``name`` the exception class."""

    def __init__(self, message: str, name: str = ""):
        super().__init__(message)
        self.name = name


class OdooHttpError(OdooError):
    """The HTTP exchange failed (status, redirect, network, answer not JSON)."""

    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D102 — refuses every redirect
        return None


_SESSION_RE = re.compile(r"(?:^|[;,]\s*)session_id=([^;,\s]+)")


def session_cookie(set_cookie_headers: list[str]) -> str | None:
    """The value of the last ``session_id`` cookie among Set-Cookie header values, or None.

    An empty value (Odoo clearing the cookie) counts as None.
    """
    found = None
    for header in set_cookie_headers:
        m = _SESSION_RE.search(header)
        if m:
            found = m.group(1) or None
    return found


class OdooClient:
    """One session on one Odoo database.

    url is the server's root (``https://odoo.example.com``); timeout is per
    request, in seconds. opener exists for the tests (any object with
    ``open(request, timeout=…)``).
    """

    def __init__(self, url: str, db: str, *, allow_http: bool = False, timeout: float = 30, opener=None):
        parts = urlsplit(url.strip())
        if parts.scheme not in ("https", "http") or not parts.netloc:
            raise ValueError(tr(f"adresse Odoo invalide : {url!r}", f"invalid Odoo URL: {url!r}"))
        if parts.scheme == "http" and not allow_http:
            raise ValueError(
                tr(
                    f"http refusé (mot de passe en clair) : {url} — UIA_ALLOW_HTTP=1",
                    f"http refused (clear-text password): {url} — UIA_ALLOW_HTTP=1",
                )
            )
        self.url = f"{parts.scheme}://{parts.netloc}{parts.path.rstrip('/')}"
        self.db = db
        self.timeout = timeout
        self.session_id: str | None = None
        self.uid: int | None = None
        self._ids = itertools.count(1)
        self._opener = opener or urllib.request.build_opener(_NoRedirect())

    # ── transport ─────────────────────────────────────────────────────────

    def route(self, path: str, params: dict | None = None) -> Any:
        """POSTs a JSON-RPC call to path and returns its ``result``.

        Raises OdooError on a JSON-RPC error (Odoo's message, never the
        params), OdooHttpError on any HTTP or network failure. A
        ``session_id`` cookie in the answer replaces the one kept.
        """
        body = json.dumps({"jsonrpc": "2.0", "method": "call", "id": next(self._ids), "params": params or {}}).encode(
            "utf-8"
        )
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if self.session_id:
            headers["Cookie"] = f"session_id={self.session_id}"
        request = urllib.request.Request(self.url + path, data=body, headers=headers, method="POST")
        try:
            with self._opener.open(request, timeout=self.timeout) as response:
                raw = response.read()
                cookies = response.headers.get_all("Set-Cookie") or []
        except urllib.error.HTTPError as exc:
            raise OdooHttpError(tr(f"HTTP {exc.code} sur {path}", f"HTTP {exc.code} on {path}"), exc.code) from None
        except (urllib.error.URLError, OSError) as exc:
            reason = getattr(exc, "reason", exc)
            raise OdooHttpError(
                tr(
                    f"{path} injoignable : {reason.__class__.__name__}",
                    f"{path} unreachable: {reason.__class__.__name__}",
                )
            ) from None
        sid = session_cookie(cookies)
        if sid:
            self.session_id = sid
        try:
            answer = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise OdooHttpError(tr(f"réponse non JSON sur {path}", f"not JSON on {path}")) from None
        if not isinstance(answer, dict):
            raise OdooHttpError(tr(f"réponse inattendue sur {path}", f"unexpected answer on {path}"))
        if answer.get("error"):
            error = answer["error"] if isinstance(answer["error"], dict) else {}
            data = error.get("data") if isinstance(error.get("data"), dict) else {}
            message = data.get("message") or error.get("message") or tr("erreur Odoo", "Odoo error")
            raise OdooError(f"{path}: {message}", data.get("name", ""))
        return answer.get("result")

    # ── Odoo ──────────────────────────────────────────────────────────────

    def login(self, login: str, password: str) -> dict:
        """Opens the session; returns the session info. Raises OdooError when Odoo refuses the pair.

        The message names the login, never the password.
        """
        try:
            info = self.route("/web/session/authenticate", {"db": self.db, "login": login, "password": password})
        except OdooError as exc:
            raise OdooError(
                tr(f"connexion refusée pour {login!r} : {exc}", f"login refused for {login!r}: {exc}"), exc.name
            ) from None
        if not isinstance(info, dict) or not info.get("uid"):
            raise OdooError(tr(f"connexion refusée pour {login!r}", f"login refused for {login!r}"))
        self.uid = int(info["uid"])
        return info

    def call_kw(self, model: str, method: str, args: list | None = None, kwargs: dict | None = None) -> Any:
        """``model.method(*args, **kwargs)`` through ``/web/dataset/call_kw``."""
        return self.route(
            f"/web/dataset/call_kw/{model}/{method}",
            {"model": model, "method": method, "args": args or [], "kwargs": kwargs or {}},
        )

    def session_info(self) -> dict:
        """``/web/session/get_session_info`` (read-only)."""
        info = self.route("/web/session/get_session_info")
        if not isinstance(info, dict):
            raise OdooHttpError(tr("get_session_info : réponse inattendue", "get_session_info: unexpected answer"))
        return info

    def partner_id(self) -> int:
        """The session's own partner: self_partner_of() on the session info, else res.users' partner_id."""
        partner = self_partner_of(self.session_info())
        if partner > 0:
            return partner
        if self.uid is None:
            raise OdooError(tr("session non ouverte", "not logged in"))
        rows = self.call_kw("res.users", "read", [[self.uid], ["partner_id"]])
        value = rows[0]["partner_id"] if rows else False
        if not value:
            raise OdooError(tr("partenaire introuvable", "partner not found"))
        return int(value[0] if isinstance(value, list) else value)


def self_partner_of(info: dict) -> int:
    """The own partner out of a session info: its Store's self, else ``partner_id``; -1 when neither says.

    Mirrors OdooDirect.selfPartnerOf of the app.
    """
    store_data = info.get("storeData") if isinstance(info.get("storeData"), dict) else {}
    store = store_data.get("Store") if isinstance(store_data.get("Store"), dict) else {}
    own = store.get("self")
    if isinstance(own, dict) and isinstance(own.get("id"), int) and own.get("type", "partner") == "partner":
        return own["id"]
    partner = info.get("partner_id")
    if isinstance(partner, int) and not isinstance(partner, bool):
        return partner
    return -1


def global_mute_of(info: dict) -> str | None:
    """The account-wide mute (``Store.settings.mute_until_dt``) of a session info, or None."""
    store_data = info.get("storeData") if isinstance(info.get("storeData"), dict) else {}
    store = store_data.get("Store") if isinstance(store_data.get("Store"), dict) else {}
    settings = store.get("settings") if isinstance(store.get("settings"), dict) else {}
    value = settings.get("mute_until_dt")
    return value if isinstance(value, str) and value else None


def message_id_of(post_result: Any) -> int | None:
    """The id of the message a ``/mail/message/post`` answer describes.

    Odoo 18 answers a Store (``{"mail.message": [{"id": …}]}``), older
    versions the message itself (``{"id": …}``). None when neither.
    """
    if isinstance(post_result, dict):
        messages = post_result.get("mail.message")
        if isinstance(messages, list) and messages and isinstance(messages[0], dict):
            mid = messages[0].get("id")
            if isinstance(mid, int):
                return mid
        mid = post_result.get("id")
        if isinstance(mid, int) and not isinstance(mid, bool):
            return mid
    return None


def reaction_count_of(messages_result: Any, message_id: int, content: str, partner_id: int) -> int:
    """How many times partner_id appears among those who reacted content on message_id.

    messages_result is the answer of ``/discuss/channel/messages``: Odoo 18
    puts the reactions in its Store, ``data.MessageReactions``, one entry
    per (message, content) whose ``personas`` lists ``{"id", "type"}``.
    The model ``mail.message.reaction`` itself is readable by
    base.group_system only, so an ordinary user counts through this route.
    0 when the entry, or the partner in it, is absent.
    """
    data = messages_result.get("data") if isinstance(messages_result, dict) else None
    groups = data.get("MessageReactions") if isinstance(data, dict) else None
    if not isinstance(groups, list):
        return 0
    count = 0
    for group in groups:
        if not isinstance(group, dict) or group.get("content") != content:
            continue
        message = group.get("message")
        if isinstance(message, dict):  # Store.one_id of a message is its bare id; a dict is tolerated
            message = message.get("id")
        if message != message_id:
            continue
        personas = group.get("personas")
        if not isinstance(personas, list):
            continue
        count += sum(
            1 for p in personas if isinstance(p, dict) and p.get("type") == "partner" and p.get("id") == partner_id
        )
    return count


def odoo_datetime_epoch(value: Any) -> float | None:
    """An Odoo UTC datetime (``YYYY-MM-DD HH:MM:SS``) as epoch seconds; None for false, empty or malformed."""
    if not isinstance(value, str) or not value or value == "false":
        return None
    try:
        return float(timegm(strptime(value[:19], "%Y-%m-%d %H:%M:%S")))
    except ValueError:
        return None


# ── The summary count (UnreadSummary.java) ───────────────────────────────


@dataclass(frozen=True)
class UnreadCount:
    """What the app's summary counts: chat (conversations), inbox, and their total."""

    chat: int
    inbox: int

    @property
    def total(self) -> int:
        return self.chat + self.inbox


def _id_of(value: Any) -> int:
    if isinstance(value, bool):
        return -1
    if isinstance(value, int):
        return value
    if isinstance(value, dict) and isinstance(value.get("id"), int):
        return value["id"]
    return -1


def unread_summary(
    mail_data: dict,
    self_partner: int,
    global_mute_until: str | None,
    now_epoch: float,
    channel_notifications: str | None = None,
) -> UnreadCount:
    """The unread count of one account, as the app's UnreadSummary.of computes it.

    From the ``result`` of ``/mail/data`` (init_messaging,
    channels_as_member): a chat or group counts its unread messages, a
    channel only its mentions, a muted conversation (its own mute or the
    account-wide one still ahead) nothing, a direct chat only while
    pinned, a channel whose pushes are off (``no_notif``, its own or the
    general one) nothing; the inbox counter is added once minus the
    mentions the channels count themselves, never below 0. A Store "self"
    wins over self_partner.
    """
    res = mail_data if isinstance(mail_data, dict) else {}
    store = res.get("Store") if isinstance(res.get("Store"), dict) else {}
    partner = _id_of(store.get("self"))
    if partner < 0:
        partner = self_partner
    inbox = store.get("inbox") if isinstance(store.get("inbox"), dict) else {}
    inbox_counter = inbox.get("counter", 0) if isinstance(inbox.get("counter", 0), int) else 0

    members = {m["id"]: m for m in res.get("discuss.channel.member") or [] if isinstance(m, dict) and "id" in m}
    self_by_channel: dict[int, dict] = {}
    for m in members.values():
        if m.get("_DELETE"):
            continue
        thread = m.get("thread") if isinstance(m.get("thread"), dict) else {}
        channel_id = thread.get("id", -1) if thread.get("model") == "discuss.channel" else -1
        if channel_id >= 0 and partner >= 0 and _id_of(m.get("persona")) == partner:
            self_by_channel[channel_id] = m

    def ahead(value: Any) -> bool:
        epoch = odoo_datetime_epoch(value)
        return epoch is not None and epoch > now_epoch

    mentions = 0
    counted = 0
    for c in res.get("discuss.channel") or []:
        if not isinstance(c, dict) or "id" not in c or c.get("_DELETE"):
            continue
        needaction = c.get("message_needaction_counter", 0) or 0
        mentions += needaction
        own = self_by_channel.get(c["id"])
        is_member = own is not None
        if "selfMember" in c:
            sm = c["selfMember"]
            if isinstance(sm, dict):
                own, is_member = sm, True
            elif isinstance(sm, int) and not isinstance(sm, bool):
                own = members.get(sm, own)
                is_member = True
            elif sm is True:
                is_member = True
            elif sm is None or sm is False:
                own, is_member = None, False
        kind = c.get("channel_type", "")
        if not is_member or (kind == "chat" and not c.get("is_pinned", False)):
            continue
        unread = (own or {}).get("message_unread_counter", 0) or 0
        count = needaction if kind == "channel" else unread
        custom = c.get("custom_notifications")
        pushes_nothing = (custom == "no_notif") if isinstance(custom, str) else channel_notifications == "no_notif"
        muted = ahead(c.get("mute_until_dt")) or ahead(global_mute_until) or (kind == "channel" and pushes_nothing)
        if not muted:
            counted += count
    return UnreadCount(chat=counted, inbox=max(0, inbox_counter - mentions))
