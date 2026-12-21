"""Add the bench application and its ntfy link to the app; only the bench runs it.

The ERPLibre mobile test bench (TODO › Execute › Mobile) writes the
configuration and runs ``run.py bench_setup``: without ``UIA_BENCH_SETUP=1``
every check is skipped, so a run of every scenario against another server
adds nothing to the phone.

Checks, in order, each one idempotent:

- ``application_du_banc``: Services › Applications holds (UIA_CHAT_SERVER,
  UIA_SELF_LOGIN), else the add form is filled (URL, user, password and,
  under « Synchronisation Odoo », UIA_CHAT_DB) and submitted. The app may
  show its biometric prompt: a person touches the sensor within 60 s.
- ``option_http``: for an ``http://`` server with UIA_ALLOW_HTTP=1, the ℹ
  dialog of the application tells whether the app refuses http; only then
  is Options › Synchronisation Odoo › « Autoriser http » ticked, once. The
  option is global to the app.
- ``serveur_joignable``: the ℹ dialog shows the server's version, which
  proves that the app reaches it (over https: that it trusts the bench's
  CA).
- ``lien_ntfy``: runs only once ``serveur_joignable`` passed. The chat
  list is opened first, so that the app asks the bench's version and lists
  it among the chat accounts. The account's card is then found by the
  names sourceLabels may give it; a name another application of the list
  may carry too (same first DNS label, same host, same user) is refused,
  so the link never goes to the card of another account. UIA_NTFY_LINK is
  typed into Options › Notifications du clavardage › « Coller le lien » of
  that card. When another account has no ntfy, « Appliquer aussi aux
  comptes sans ntfy », ticked each time the section mounts, must read
  unticked before « Appliquer » is pressed: a box that exposes its state
  is unticked and read again. A box that exposes none (a <label> that
  wraps its checkbox hides the state, and some WebView versions hide every
  state) is read from the DOM through the WebView DevTools (uia.webview,
  debug APK only), unticked and read there again; when DevTools does not
  answer either, the check fails before anything is applied, with the
  steps to apply the link by hand. The
  accounts are read again afterwards and a link that reached another one
  fails the check.

The password and UIA_NTFY_LINK are secrets: typed with
``type_text(secret=True)``, never used as a search criterion, masked in
every line, error and saved dump. The typed link is read back from the
card's field, found by its place, and a mismatch is reported by the ntfy
URL the field holds, never by the field's text. ``application_du_banc``
and ``lien_ntfy`` type a secret, so their failures keep the dump only, no
screenshot.

Each check after the first runs only when no earlier one failed.

Writes: the application, the http option, the account's ntfy. The other
applications are only read: no row but the bench's is tapped, and only on
its ℹ.
"""

from __future__ import annotations

import re
import time
from urllib.parse import parse_qs

from uia import app, applications, chat, webview
from uia.config import _flag, chat_config
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr
from uia.nodes import Node, find_all
from uia.runner import FAIL, PASS
from uia.textinput import UnsupportedText, check_typable

NAME = "bench_setup"
TITLE = ("Application du banc d'essai", "Bench application")

CHECKS = ("application_du_banc", "option_http", "serveur_joignable", "lien_ntfy")
# A check that runs only after this other one passed: the link goes to an
# account whose server the app reaches, never on the strength of a skip.
NEEDS_PASS = {"lien_ntfy": "serveur_joignable"}
ONLY_BENCH = (
    "seul le banc lance bench_setup (UIA_BENCH_SETUP=1)",
    "only the bench runs bench_setup (UIA_BENCH_SETUP=1)",
)

# Options › Synchronisation Odoo (OptionsSyncComponent), src/i18n/fr.ts
# button.odoo_sync: the header reads as one node, its title followed by the
# row's state and the chevron, an icon possibly before it.
SYNC_HEADER_RE = re.compile(r"^\W*Synchronisation Odoo\b")
# sync.security_title, the group holding « Autoriser http »; its small
# capitals may reach the dump upper-cased.
SECURITY_TITLE_RE = re.compile(r"(?i)^\W*sécurité\W*$")
ALLOW_HTTP_LABEL = "Autoriser http (non chiffré)"  # sync.allow_http, the <label> wrapping the box

# Options › Notifications du clavardage (OptionsChatNotificationsComponent)
APPLY_OTHERS_LABEL = "Appliquer aussi aux comptes sans ntfy"  # chat.push_apply_others, its <label>
APPLY_OTHERS_ID = "chat-notifications__apply-others"  # the id of that <label>'s checkbox
PUSH_PASTE = "Coller le lien"  # chat.push_paste
PUSH_APPLY = "Appliquer"  # chat.push_apply
PUSH_APPLIED = "ntfy configuré."  # chat.push_applied
# chat.push_apply_failed, chat.push_link_bad, chat.push_action_failed
PUSH_BAD_RE = re.compile(r"^(ntfy a refusé|Ce n'est pas un lien ntfy|Le changement a échoué)")
HOME_CHAT_CARD = re.compile(r"(?i)^clavardage\b")  # the home card's aria-label: label.chat or chat.tile_unread
LINK_PREFIX = "erplibre-ntfy:setup?"


# ── Pure helpers ─────────────────────────────────────────────────────────


def _is_box(node: Node) -> bool:
    return node.class_name.endswith("CheckBox")


def box_checked(node: Node) -> bool | None:
    """Whether a checkbox node reads ticked; None when the WebView exposes no state.

    A box that is not checkable says nothing: its checked attribute stays
    false even when ticked, so it is never read as unticked.
    """
    return node.checked if node.checkable else None


def box_state(d, box: Node, label: str) -> tuple[bool | None, bool]:
    """(state, from_dom): the box's state as uiautomator reads it, else as the DOM holds it.

    from_dom is True when uiautomator exposed no state and the answer is
    the one of webview.checkbox_state() for the <label> reading label,
    so a read after a tap goes to the same source. A dump may itself come
    from the DOM (Device.fast_dump) and the next one from uiautomator,
    which hides the state: a read after a tap that started from the dump
    goes through box_state again, the DOM answering when the dump does
    not. state is None when neither source answers.
    """
    state = box_checked(box)
    if state is not None:
        return state, False
    return webview.checkbox_state(d, label), True


def allow_http_box(nodes: list[Node]) -> Node | None:
    """The « Autoriser http » checkbox of the open Synchronisation Odoo section, or None.

    Its <label> wraps it, so it has no text: it is the first checkbox after
    the « Sécurité » group title (the last node matching SECURITY_TITLE_RE),
    whose ⓘ button comes between them. None while that title is not in the
    dump.
    """
    titles = find_all(nodes, regex=SECURITY_TITLE_RE)
    if not titles:
        return None
    boxes = [n for n in nodes if n.index > titles[-1].index and _is_box(n)]
    return boxes[0] if boxes else None


def apply_others_box(nodes: list[Node]) -> Node | None:
    """The « Appliquer aussi aux comptes sans ntfy » checkbox, or None.

    It has no text either: it follows the account cards, after the last
    card's heading, and is told from the card's own switches (inbox,
    quiet hours), which come before it, by its id APPLY_OTHERS_ID. None
    while no card is in the dump, or while the box is still below it.
    """
    cards = chat.account_cards(nodes)
    if not cards:
        return None
    last = cards[-1].label_node.index
    boxes = [n for n in nodes if n.index > last and _is_box(n) and n.resource_id == APPLY_OTHERS_ID]
    return boxes[0] if boxes else None


def reach_above(d, pick, what: str, max_swipes: int = 12) -> Node:
    """Swipes back up the page until pick(dump) gives a node clear of its edges; returns it.

    The reverse of applications.reach, for a node above the screen: a card
    once « Appliquer aussi aux comptes sans ntfy », which follows every
    card, was reached. The node's centre must sit below the page's top edge
    (app.page_top) and above the navigation (app.safe_bottom). Raises
    UiError naming what after max_swipes.
    """
    width, height = d.screen_size()
    for _ in range(max_swipes + 1):
        nodes = d.dump()
        found = pick(nodes)
        if (
            found is not None
            and found.visible
            and app.page_top(nodes) + 10 < found.center[1] < app.safe_bottom(d, nodes) - 10
        ):
            return found
        d.shell("input", "swipe", str(width // 2), str(height * 4 // 10), str(width // 2), str(height * 6 // 10), "400")
        time.sleep(0.6)
    raise UiError(tr(f"pas atteignable : {what}", f"not reachable: {what}"))


def card_nodes(nodes: list[Node], label: str) -> list[Node]:
    """The nodes of the one card named label, heading included; empty when not exactly one."""
    cards = chat.account_cards(nodes)
    found = [k for k, c in enumerate(cards) if c.label == label]
    if len(found) != 1:
        return []
    k = found[0]
    start = cards[k].label_node.index
    end = cards[k + 1].label_node.index if k + 1 < len(cards) else len(nodes)
    return [n for n in nodes if start <= n.index < end]


def card_control(nodes: list[Node], label: str, kind: str) -> Node | None:
    """In the card label: its « Coller le lien » button (kind "paste"), the
    paste field after it ("field") or the « Appliquer » after that field
    ("apply"); None when not in nodes."""
    body = card_nodes(nodes, label)
    paste = [n for n in body if n.class_name.endswith("Button") and n.text == PUSH_PASTE]
    if kind == "paste" or not paste:
        return paste[0] if paste else None
    fields = [n for n in body if n.index > paste[0].index and n.class_name.endswith("EditText")]
    if kind == "field" or not fields:
        return fields[0] if fields else None
    apply = [n for n in body if n.index > fields[0].index and n.class_name.endswith("Button") and n.text == PUSH_APPLY]
    return apply[0] if apply else None


def link_ntfy_url(link: str) -> str:
    """The ntfy URL a setup link subscribes the phone to (its ``url``); ValueError otherwise."""
    if not link.startswith(LINK_PREFIX):
        raise ValueError(tr(f"pas un lien {LINK_PREFIX}…", f"not a {LINK_PREFIX}… link"))
    values = parse_qs(link[len(LINK_PREFIX) :])
    if not values.get("url"):
        raise ValueError(tr("lien sans url", "link without url"))
    return values["url"][0]


def read_link(text: str | None) -> str:
    """What a link field holds, told without its text: the ntfy URL of a setup link, else its kind.

    The text may be the setup link, whose token is a secret: only the
    ``url`` of a link starting with LINK_PREFIX is shown.
    """
    if text is None:
        return tr("champ introuvable", "field not found")
    if not text:
        return tr("champ vide", "empty field")
    if not text.startswith(LINK_PREFIX):
        return tr(f"pas un lien {LINK_PREFIX}…", f"not a {LINK_PREFIX}… link")
    try:
        url = link_ntfy_url(text)
    except ValueError:
        return tr("lien sans url", "link without url")
    return tr(f"lien vers {url}", f"link to {url}")


def shared_names(url: str, db: str, login: str, apps: list[tuple[str, str]]) -> set[str]:
    """The names of label_candidates(url, db, login) that another application may carry too.

    apps is the Applications list as (url, username); the row (url, login)
    is the bench's own and is left out. sourceLabels names a chat account
    after the first DNS label of its host, then its host, then
    host/database, then "first label · user", each name built from the
    account's own url, database and user: another application carries the
    first label when its own first label is the same, the host and every
    host/database when its host is the same (the list shows no database),
    and "first label · user" when both the first label and the user are
    the same. A url the app cannot parse counts as its own host, as hostOf
    reads it.
    """
    host = chat.label_host(url)
    if not host:
        return set()
    first = host.split(".")[0]
    out: set[str] = set()
    for other_url, user in apps:
        if applications.same_url(other_url, url) and user == login:
            continue
        other_host = chat.label_host(other_url) or other_url.strip().lower()
        other_first = other_host.split(".")[0]
        if other_first == first:
            out.add(first)
            if user == login:
                out.add(f"{first} · {login}")
        if other_host == host:
            out.add(host)
            if db:
                out.add(f"{host}/{db}")
    return out


def bench_label(seen: dict[str, list[str]], candidates: list[str]) -> tuple[str | None, bool]:
    """(label, ambiguous): the first candidate that names exactly one card of seen.

    seen maps a card name to the ntfy of each card carrying it. ambiguous
    is True when no candidate names one card and one names several (two
    bench applications, http and https, share every name).
    """
    for name in candidates:
        if len(seen.get(name, [])) == 1:
            return name, False
    return None, any(len(seen.get(name, [])) > 1 for name in candidates)


def choose_label(seen: dict[str, list[str]], candidates: list[str], shared: set[str]) -> str:
    """The card name of the bench account among seen; UiError when none is certain.

    Only the candidates outside shared are tried, so the name found is one
    no other application may carry. A card under a name of shared fails
    with "several applications share the bench's name" rather than
    guessing; two cards under one name fail as ambiguous.
    """
    allowed = [name for name in candidates if name not in shared]
    label, ambiguous = bench_label(seen, allowed)
    if ambiguous:
        raise UiError(
            tr(
                f"plusieurs comptes portent le nom du banc (http et https ?) : {allowed} — "
                "garder une seule application du banc",
                f"several accounts carry the bench's name (http and https?): {allowed} — "
                "keep one bench application only",
            )
        )
    if label is not None:
        return label
    blocked = [name for name in candidates if name in shared and name in seen]
    if blocked:
        own = allowed or tr("aucun", "none")
        raise UiError(
            tr(
                f"plusieurs applications partagent le nom du banc : {blocked} — "
                f"le compte du banc n'a pas de nom propre parmi {own}",
                f"several applications share the bench's name: {blocked} — "
                f"the bench account has no name of its own among {own}",
            )
        )
    shown = ", ".join(sorted(seen)) or tr("aucun", "none")
    raise UiError(
        tr(
            f"compte du banc introuvable : {allowed} (vus : {shown})",
            f"bench account not found: {allowed} (seen: {shown})",
        )
    )


# ── Steps on the phone ───────────────────────────────────────────────────


def wait_link_typed(d, label: str, link: str, timeout: float = 10) -> None:
    """Dumps until the link field of the card label reads link; UiError after timeout.

    The field is found by its place in the card (card_control), never by
    the link as a criterion; the error tells read_link() of the last text.
    """
    deadline = time.monotonic() + timeout
    while True:
        field = card_control(d.dump(), label, "field")
        text = field.text if field is not None else None
        if text == link:
            return
        if time.monotonic() >= deadline:
            raise UiError(
                tr(
                    f"le champ du lien ne lit pas le lien tapé ({label}) : {read_link(text)}",
                    f"the link field does not read the typed link ({label}): {read_link(text)}",
                )
            )
        time.sleep(0.3)


def section_cards(d, max_swipes: int = 12) -> dict[str, list[str]]:
    """Opens Notifications du clavardage and reads every card down to the box that follows them.

    « État de l'écoute » heads the section, above the cards: the read goes
    on until « Appliquer aussi aux comptes sans ntfy » (apply_others_box)
    shows, which ends the list of cards.

    The section mounts anew (from the home screen), which ticks
    « Appliquer aussi aux comptes sans ntfy » again.
    """
    chat.open_push_section(d)
    width, height = d.screen_size()
    seen: dict[str, list[str]] = {}
    for _ in range(max_swipes + 1):
        nodes = d.dump()
        here: dict[str, list[str]] = {}
        for card in chat.account_cards(nodes):
            here.setdefault(card.label, []).append(card.ntfy)
        for name, ntfys in here.items():
            if len(ntfys) >= len(seen.get(name, [])):
                seen[name] = ntfys
        if apply_others_box(nodes) is not None:
            break
        d.shell("input", "swipe", str(width // 2), str(height * 6 // 10), str(width // 2), str(height * 4 // 10), "400")
        time.sleep(0.6)
    return seen


def refresh_chat_sources(ctx) -> None:
    """Opens the chat list, which asks every application its Odoo version online.

    A new application becomes an account of the notification options once
    its version is known; the list's refresh records it.
    """
    d = ctx.device
    app.reset_to_home(d)
    d.tap(d.wait_for(timeout=10, regex=HOME_CHAT_CARD))
    ctx.log(tr("liste du clavardage ouverte pour lire la version", "chat list opened to read the version"))
    time.sleep(10)


def turn_on_http(d) -> None:
    """Ticks Options › Synchronisation Odoo › « Autoriser http » once.

    Called only when the app has just refused http. The box is read
    through box_state (uiautomator, else the DOM through DevTools):
    already ticked, it is left alone; tapped, it must read ticked
    afterwards from the same source (a dump, else the DOM), else UiError.
    A box neither source reads is tapped once, the refusal telling that it
    was clear; the caller's next ℹ probe tells whether http is now allowed.
    """
    chat.ensure_screen(d)
    app.reset_to_home(d)
    d.tap(d.wait_for(timeout=10, text=app.NAV_OPTIONS, class_name="TextView"))
    for _ in range(2):
        app.tap_in_view(d, regex=SYNC_HEADER_RE)
        time.sleep(1.0)
        if d.find(regex=SECURITY_TITLE_RE) is not None:
            break
    box = applications.reach(d, allow_http_box, "« Autoriser http »")
    state, from_dom = box_state(d, box, ALLOW_HTTP_LABEL)
    if state is True:
        return
    d.tap(box)
    time.sleep(1.0)
    if state is None:
        return
    if from_dom:
        after = webview.checkbox_state(d, ALLOW_HTTP_LABEL)
    else:
        after, _ = box_state(d, applications.reach(d, allow_http_box, "« Autoriser http »"), ALLOW_HTTP_LABEL)
    if after is not True:
        raise UiError(tr("« Autoriser http » ne se coche pas", "« Autoriser http » does not tick"))


def untick_apply_others(d, label: str, without: list[str]) -> None:
    """Makes « Appliquer aussi aux comptes sans ntfy » read unticked, or raises UiError.

    without names the other accounts that have no ntfy, which « Appliquer »
    would also give the link to while the box is ticked. The box is read
    through box_state (uiautomator, else the DOM through DevTools); it is
    tapped only when ticked, then read again from the same source (a dump,
    else the DOM) and must read unticked. A box neither source reads is not
    tapped: nothing tells where a tap left it, so the check fails with the
    steps to apply by hand.
    """
    what = "« Appliquer aussi aux comptes sans ntfy »"
    box = applications.reach(d, apply_others_box, what)
    state, from_dom = box_state(d, box, APPLY_OTHERS_LABEL)
    if state is None:
        raise UiError(
            tr(
                f"{what} ne montre pas son état : rien n'est appliqué, pour ne pas donner le lien du banc à "
                f"{without}. À la main : Options › Notifications du clavardage, décocher la case, coller "
                f"UIA_NTFY_LINK sur la carte « {label} », Appliquer",
                f"{what} exposes no state: nothing is applied, so as not to give the bench's link to "
                f"{without}. By hand: Options › Notifications du clavardage, untick the box, paste "
                f"UIA_NTFY_LINK into the card « {label} », Appliquer",
            )
        )
    if state:
        d.tap(box)
        time.sleep(0.8)
        if from_dom:
            after = webview.checkbox_state(d, APPLY_OTHERS_LABEL)
        else:
            after, _ = box_state(d, applications.reach(d, apply_others_box, what), APPLY_OTHERS_LABEL)
        if after is None:
            raise UiError(
                tr(
                    f"{what} illisible après le toucher : rien n'est appliqué",
                    f"{what} unreadable after the tap: nothing applied",
                )
            )
        if after is not False:
            raise UiError(tr(f"{what} toujours coché : rien n'est appliqué", f"{what} still ticked: nothing applied"))


# ── Checks ───────────────────────────────────────────────────────────────


class BenchRun:
    """The bench_setup values of one run, read from the configuration."""

    def __init__(self, ctx):
        self.ctx = ctx
        self.d = ctx.device
        self.chat = chat_config(ctx.config)

    def check_application(self) -> None:
        ctx = self.ctx
        url = ctx.require_config("UIA_CHAT_SERVER", tr("URL de l'application du banc", "the bench application's URL"))
        login = ctx.require_config("UIA_SELF_LOGIN", tr("utilisateur du téléphone", "the phone's user"))
        applications.open_applications(self.d)
        if applications.entry_present(self.d, url, login):
            ctx.log(tr(f"déjà présente : {url} — {login}", f"already there: {url} — {login}"))
            return
        ctx.log(tr(f"ajout de {url} — {login}", f"adding {url} — {login}"))
        applications.add_application(ctx, method="ui")
        applications.open_applications(self.d)
        if not applications.entry_present(self.d, url, login):
            raise UiError(
                tr(f"application absente après l'ajout : {url} — {login}", f"not listed after adding: {url} — {login}")
            )

    def check_http(self) -> None:
        url, login = self.chat.server, self.chat.self_login
        if not url.lower().startswith("http://"):
            raise ScenarioSkipped(
                tr("serveur https : option http laissée telle quelle", "https server: http option left as is")
            )
        if not self.chat.allow_http:
            raise ScenarioSkipped(
                tr(
                    "UIA_ALLOW_HTTP n'est pas 1 : option http laissée telle quelle",
                    "UIA_ALLOW_HTTP is not 1: http option left as is",
                )
            )
        state, text = applications.probe(self.d, url, login)
        if state == "error" and applications.http_refused(text):
            self.ctx.log(
                tr("l'app refuse http : « Autoriser http » coché", "the app refuses http: « Autoriser http » ticked")
            )
            turn_on_http(self.d)
            state, text = applications.probe(self.d, url, login)
            if state == "error" and applications.http_refused(text):
                raise UiError(
                    tr(
                        f"http toujours refusé après la case : « {text} »",
                        f"http still refused after the box: « {text} »",
                    )
                )
        else:
            self.ctx.log(tr("http déjà accepté par l'app", "http already allowed by the app"))

    def check_reachable(self) -> None:
        url, login = self.chat.server, self.chat.self_login
        state, text = applications.probe(self.d, url, login)
        if state != "ok":
            hint = ""
            if url.lower().startswith("https://"):
                hint = tr(" (autorité du banc installée sur le téléphone ?)", " (bench CA installed on the phone?)")
            raise UiError(
                tr(f"l'app ne joint pas {url} : « {text} »{hint}", f"the app cannot reach {url}: « {text} »{hint}")
            )
        self.ctx.log(tr(f"l'app joint {url} : {text}", f"the app reaches {url}: {text}"))

    def candidates(self) -> list[str]:
        names = chat.label_candidates(self.chat.server, self.chat.db, self.chat.self_login)
        return ([self.chat.label] if self.chat.label else []) + names

    def find_label(self) -> tuple[str, dict[str, list[str]]]:
        """The bench account's card name and the cards read; UiError when not certain.

        Reads the Applications list for the names other applications may
        carry, opens the chat list so that the bench application becomes
        a chat account, then reads the cards.
        """
        applications.open_applications(self.d)
        apps = applications.list_entries(self.d)
        if not any(applications.same_url(u, self.chat.server) and n == self.chat.self_login for u, n in apps):
            raise UiError(
                tr(
                    f"application du banc absente de la liste lue : {apps}",
                    f"bench application not in the list read: {apps}",
                )
            )
        shared = shared_names(self.chat.server, self.chat.db, self.chat.self_login, apps)
        if shared:
            self.ctx.log(tr(f"noms partagés, refusés : {sorted(shared)}", f"shared names, refused: {sorted(shared)}"))
        refresh_chat_sources(self.ctx)
        seen = section_cards(self.d)
        return choose_label(seen, self.candidates(), shared), seen

    def check_ntfy(self) -> None:
        ctx, d = self.ctx, self.d
        link = ctx.require_config(
            "UIA_NTFY_LINK", tr("lien erplibre-ntfy:setup du banc", "the bench's erplibre-ntfy:setup link")
        )
        try:
            expected = link_ntfy_url(link)
            check_typable(link, secret=True)
        except (ValueError, UnsupportedText) as exc:
            raise UiError(f"UIA_NTFY_LINK: {exc}") from None
        label, seen = self.find_label()
        if seen[label][0] == expected:
            ctx.log(tr(f"« {label} » a déjà ntfy {expected}", f"« {label} » already has ntfy {expected}"))
            return
        without = [name for name, ntfys in seen.items() if name != label and chat.NTFY_NONE in ntfys]
        chat.open_push_section(d)

        def find_paste(nodes: list[Node]) -> Node | None:
            return card_control(nodes, label, "paste")

        if without:
            untick_apply_others(d, label, without)
            ctx.log(
                tr(
                    f"lien pour « {label} » seulement (sans ntfy : {without})",
                    f"link for « {label} » only (without ntfy: {without})",
                )
            )
            # The box follows every card: the card is above the screen now
            d.tap(reach_above(d, find_paste, f"{PUSH_PASTE} ({label})"))
        else:
            d.tap(applications.reach(d, find_paste, f"{PUSH_PASTE} ({label})"))
        time.sleep(0.8)
        d.tap(
            applications.reach(
                d,
                lambda nodes: card_control(nodes, label, "field"),
                tr(f"champ du lien ({label})", f"link field ({label})"),
            )
        )
        time.sleep(0.4)
        d.type_text(link, secret=True)
        wait_link_typed(d, label, link)
        d.hide_keyboard()
        d.tap(applications.reach(d, lambda nodes: card_control(nodes, label, "apply"), f"{PUSH_APPLY} ({label})"))
        name, node = d.wait_any(
            {
                "ok": {"text": PUSH_APPLIED},
                "bad": {"regex": PUSH_BAD_RE},
                "permission": {"resource_id": "permission_message"},
            },
            timeout=30,
        )
        if name == "bad":
            raise UiError(f"« {node.text} »")
        if name == "permission":
            raise UiError(
                tr(
                    "Android demande la permission de notifier : l'accorder d'abord (banc : n)",
                    "Android asks for the notification permission: grant it first (bench: n)",
                )
            )
        after = section_cards(d)
        if after.get(label, [""])[0] != expected:
            raise UiError(
                tr(
                    f"« {label} » lit ntfy {after.get(label)}, attendu {expected}",
                    f"« {label} » reads ntfy {after.get(label)}, expected {expected}",
                )
            )
        leaked = [
            name
            for name, ntfys in after.items()
            if name != label and expected in ntfys and expected not in seen.get(name, [])
        ]
        if leaked:
            raise UiError(tr(f"le lien est aussi allé à : {leaked}", f"the link also reached: {leaked}"))
        ctx.log(f"« {label} » → ntfy {expected}")


def run(ctx) -> None:
    if not _flag(ctx.config.get("UIA_BENCH_SETUP")):

        def skip() -> None:
            raise ScenarioSkipped(tr(*ONLY_BENCH))

        for name in CHECKS:
            ctx.check(name, skip)
        return
    state = BenchRun(ctx)
    steps = dict(
        zip(CHECKS, (state.check_application, state.check_http, state.check_reachable, state.check_ntfy), strict=True)
    )

    def after_earlier(name, fn):
        def call() -> None:
            failed = [r.name for r in ctx.results if r.status == FAIL]
            if failed:
                names = ", ".join(failed)
                raise ScenarioSkipped(tr(f"échec plus haut : {names}", f"an earlier check failed: {names}"))
            needed = NEEDS_PASS.get(name)
            if needed and not any(r.name == needed and r.status == PASS for r in ctx.results):
                raise ScenarioSkipped(tr(f"{needed} n'a pas réussi", f"{needed} did not pass"))
            fn()

        return call

    ctx.check(CHECKS[0], steps[CHECKS[0]])
    for name in CHECKS[1:]:
        ctx.check(name, after_earlier(name, steps[name]))
