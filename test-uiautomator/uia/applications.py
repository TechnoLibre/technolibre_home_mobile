"""The Services › Applications screen: its list, the add form and the ℹ probe.

Labels are the French texts of ``src/i18n/fr.ts`` (key in the comment) and
the HTML ids of ``src/components/applications``. The list is folded when
the screen opens (« Afficher (N) »); each entry is the application's URL,
then its username, then four buttons. Only the ℹ button is ever tapped: it
opens a read-only dialog that logs in and lists the server's models,
which makes it the probe of what the app itself can reach.

add_application opens the manual block of the add form when it is folded
(« ou saisir manuellement »), types the URL, the username, the password and
the database, unfolding the Odoo sync row for the last, and submits it. The app may then ask for the
biometric prompt (BiometryUtils.authenticateIfAvailable): a person must
touch the sensor, and add_application waits for it up to BIOMETRIC_WAIT
seconds. The password is typed as a secret (Device.type_text) and never
read back: the check that adds the application keeps no screenshot.
"""

from __future__ import annotations

import re
import time
from typing import Callable

from . import app, console
from .device import Device
from .errors import UiError, UiTimeout
from .lang import tr
from .nodes import Node, find_all, parse_dump

NAV_SERVICES = "Services"  # nav.services, the route /applications
ADD_LINK_ID = "applications-add"  # button.add_application
LIST_ID = "applications-list"
SHOW_RE = re.compile(r"^Afficher\s*\(\d+\)")  # button.show "(N)"
HIDE_RE = re.compile(r"^Masquer\s*\(\d+\)")  # button.hide "(N)"
EMPTY_ID = "applications-empty"

FORM_ID = "app-add__form"
URL_ID = "app-add__url"
USERNAME_ID = "app-add__username"
PASSWORD_ID = "app-add__password"
DATABASE_ID = "app-add__database"
SUBMIT_ID = "app-add__submit"
# app_form.sync_title + app_form.optional, read as one text or with the
# icon and parentheses of the older label « ☁ Synchronisation Odoo (optionnel) »
SYNC_SUMMARY_RE = re.compile(r"^\W*Synchronisation Odoo\W*(\(?optionnel\)?)?\W*$")
# app_form.or_manual, the summary of the folded manual block (older: « Saisir manuellement »)
MANUAL_RE = re.compile(r"(?i)^\W*(ou )?saisir manuellement\W*$")
#: Seconds add_application waits for the URL field before it opens the manual block.
MANUAL_WAIT = 3

INFO_TEXT = "ℹ"  # the info button of a row
INFO_DESC = "Informations Odoo"  # button.odoo_info, its title
INFO_LOADING = "Chargement…"
INFO_OK_RE = re.compile(r"^(Odoo \d+|\d+ modèles)$")  # dialog version / model count
INFO_COPY = "📋 Copier"  # shown with an error only
INFO_CLOSE = "✕"
# InsecureHttpError of src/services/odoo/httpPolicy.ts
HTTP_REFUSED = "Connexion http non chiffrée refusée"

BIOMETRIC_WAIT = 60.0
#: The request shown while the app waits for the fingerprint sensor, (French, English).
TOUCH_SENSOR = ("touchez le capteur d'empreinte du téléphone", "touch the phone's fingerprint sensor")
BIOMETRIC_RE = re.compile(r"(?i)biometric|fingerprint")


def same_url(a: str, b: str) -> bool:
    """Whether two URLs are the same once a trailing slash is ignored."""
    return a.strip().rstrip("/") == b.strip().rstrip("/")


def _list_nodes(nodes: list[Node]) -> list[Node]:
    """The descendants of the application list, in order; empty when the list is folded."""
    start = find_all(nodes, resource_id=LIST_ID)
    if not start:
        return []
    parent = start[0]
    out = []
    for n in nodes[parent.index + 1 :]:
        if n.depth <= parent.depth:
            break
        out.append(n)
    return out


def list_rows(nodes: list[Node]) -> list[list[Node]]:
    """The rows of the application list: each direct child of the list with its descendants.

    The info dialog of a row is a sibling of the rows (the item template
    has two roots), so it comes out as a row of its own.
    """
    body = _list_nodes(nodes)
    if not body:
        return []
    top = body[0].depth
    rows: list[list[Node]] = []
    for n in body:
        if n.depth == top:
            rows.append([n])
        elif rows:
            rows[-1].append(n)
    return rows


def row_entry(row: list[Node]) -> tuple[str, str] | None:
    """(url, username) of a whole row; None for a partial row or the info dialog.

    uiautomator leaves out the nodes scrolled out of the screen, so a row
    half above or below it holds one of its two texts only. Reading such a
    row would pair its lone text with the next row's, and every pair after
    it would shift: only a row holding exactly its two texts counts. The
    dialog holds the close button ✕ and is never read as a row. Buttons and
    images are left out: a WebView names an <img> without alt after its
    src, so a data: URI icon reads as a text such as "svg%3e".
    """
    if any(n.class_name.endswith("Button") and n.text == INFO_CLOSE for n in row):
        return None
    texts = [
        n.text
        for n in row
        if n.text.strip() and not n.class_name.endswith(("Button", "Image"))
    ]
    return (texts[0], texts[1]) if len(texts) == 2 else None


def entries(nodes: list[Node]) -> list[tuple[str, str]]:
    """(url, username) of each whole row of the shown list, in order.

    A row's texts are its URL then its username; the buttons are left out
    (the ℹ one has text). Only the list's own rows count, so the servers
    section below it never reads as an application; a partial row is
    skipped (row_entry).
    """
    return [e for e in (row_entry(row) for row in list_rows(nodes)) if e is not None]


def find_entry(xml: str, url: str, username: str) -> bool:
    """Whether the dump xml shows an application for (url, username) in the list."""
    return any(same_url(u, url) and name == username for u, name in entries(parse_dump(xml)))


def info_button(nodes: list[Node], url: str, username: str) -> Node | None:
    """The ℹ button of the row (url, username), or None when that whole row is not in nodes."""
    for row in list_rows(nodes):
        entry = row_entry(row)
        if entry is None or not same_url(entry[0], url) or entry[1] != username:
            continue
        for m in row:
            if m.class_name.endswith("Button") and (m.text == INFO_TEXT or m.content_desc == INFO_DESC):
                return m
    return None


def info_outcome(nodes: list[Node], after: int) -> tuple[str, str]:
    """The state of the ℹ dialog read in nodes after index after: (state, text).

    state is "ok" (the version or the model count shows), "error" (the
    dialog's copy button shows; text is the message above it), "loading",
    or "none" when the dialog is not there.
    """
    rest = [n for n in nodes if n.index > after]
    copy = [n for n in rest if n.label == INFO_COPY]
    if copy:
        before = [n for n in rest if n.index < copy[0].index and n.text.strip() and n.text != INFO_CLOSE]
        return "error", before[-1].text if before else ""
    ok = [n for n in rest if INFO_OK_RE.match(n.text)]
    if ok:
        return "ok", ok[0].text
    if any(n.text == INFO_LOADING for n in rest):
        return "loading", ""
    return "none", ""


def http_refused(text: str) -> bool:
    """Whether a probe's error is the app's refusal of http (option off)."""
    return HTTP_REFUSED in text


def biometric_prompt(nodes: list[Node]) -> bool:
    """Whether the screen shows a biometric or fingerprint prompt (by its resource ids)."""
    return any(BIOMETRIC_RE.search(n.resource_id) for n in nodes)


# ── Steps on the phone ───────────────────────────────────────────────────


def reach(d: Device, pick: Callable[[list[Node]], Node | None], what: str, max_swipes: int = 8) -> Node:
    """Swipes until pick(dump) gives a node clear of the navigation bar; returns it.

    pick reads a whole dump, for the nodes no criterion names alone (a box
    without text, a button of one row). Raises UiError naming what after
    max_swipes.
    """
    width, height = d.screen_size()
    for _ in range(max_swipes + 1):
        nodes = d.dump()
        found = pick(nodes)
        if found is not None and found.visible and 0 < found.center[1] < app.safe_bottom(d, nodes) - 10:
            return found
        d.shell("input", "swipe", str(width // 2), str(height * 6 // 10), str(width // 2), str(height * 4 // 10), "400")
        time.sleep(0.6)
    raise UiError(tr(f"pas atteignable : {what}", f"not reachable: {what}"))


def open_applications(d: Device) -> None:
    """From anywhere in the app, opens Services with the application list unfolded."""
    app.reset_to_home(d)
    d.tap(d.wait_for(timeout=10, text=NAV_SERVICES, class_name="TextView"))
    d.wait_for(timeout=10, resource_id=ADD_LINK_ID)
    nodes = d.dump()
    if not find_all(nodes, regex=HIDE_RE):
        show = find_all(nodes, regex=SHOW_RE, class_name="Button")
        if not show:
            raise UiError(tr("bouton « Afficher (N) » introuvable", "button « Afficher (N) » not found"))
        d.tap(show[0])
    d.wait_any({"list": {"resource_id": LIST_ID}, "empty": {"resource_id": EMPTY_ID}}, timeout=10)


def entry_present(d: Device, url: str, username: str, max_swipes: int = 8) -> bool:
    """Whether the open list holds (url, username), scrolling down to its end."""
    width, height = d.screen_size()
    for _ in range(max_swipes + 1):
        nodes = d.dump()
        if any(same_url(u, url) and name == username for u, name in entries(nodes)):
            return True
        if find_all(nodes, resource_id="servers-options") or find_all(nodes, resource_id=EMPTY_ID):
            return False
        d.shell("input", "swipe", str(width // 2), str(height * 6 // 10), str(width // 2), str(height * 4 // 10), "400")
        time.sleep(0.6)
    return False


def list_entries(d: Device, max_swipes: int = 8) -> list[tuple[str, str]]:
    """(url, username) of every application of the open list, scrolling down to its end.

    Each dump adds the rows it shows, once each, in the order first seen.
    Raises UiError when the end of the list (the servers section or the
    empty notice) is not reached within max_swipes: a partial read cannot
    tell that no other application shares a name.
    """
    width, height = d.screen_size()
    out: list[tuple[str, str]] = []
    for _ in range(max_swipes + 1):
        nodes = d.dump()
        out.extend(e for e in entries(nodes) if e not in out)
        if find_all(nodes, resource_id="servers-options") or find_all(nodes, resource_id=EMPTY_ID):
            return out
        d.shell("input", "swipe", str(width // 2), str(height * 6 // 10), str(width // 2), str(height * 4 // 10), "400")
        time.sleep(0.6)
    raise UiError(tr("fin de la liste des applications non atteinte", "end of the application list not reached"))


def _type_into(d: Device, resource_id: str, value: str, secret: bool = False) -> None:
    """Taps the field resource_id, types value once the keyboard shows, and checks the field reads value.

    A field that lost keys is cleared and retyped (Device.type_checked). A
    secret is typed with Device.type_text(secret=True) and not read back:
    Android masks the text of a password field in the dump.
    """
    app.tap_in_view(d, resource_id=resource_id)
    if secret:
        d.wait_keyboard()
        d.type_text(value, secret=True)
    else:
        d.type_checked(value, {"resource_id": resource_id})
    d.hide_keyboard()


def add_application(ctx, method: str = "ui") -> None:
    """Adds the application of UIA_CHAT_SERVER for UIA_SELF_LOGIN, with UIA_CHAT_DB.

    method "ui" types into the add form and submits it; it is the one
    method so far, and pairing would be another. After the submit, the
    app is back on the list once the application is stored; a native
    dialog (biometric failure, already present) fails the step with its
    text. With a biometric prompt on screen and no answer within
    BIOMETRIC_WAIT seconds, it fails with TOUCH_SENSOR. Raises ValueError
    for an unknown method.
    """
    if method != "ui":
        raise ValueError(tr(f"méthode inconnue : {method!r}", f"unknown method: {method!r}"))
    url = ctx.require_config("UIA_CHAT_SERVER", tr("URL de l'application du banc", "the bench application's URL"))
    username = ctx.require_config("UIA_SELF_LOGIN", tr("utilisateur du téléphone", "the phone's user"))
    password = ctx.require_config("UIA_SELF_PASSWORD", tr("son mot de passe", "its password"))
    database = ctx.require_config("UIA_CHAT_DB", tr("la base du banc", "the bench database"))
    d = ctx.device
    open_applications(d)
    d.tap(d.wait_for(timeout=10, resource_id=ADD_LINK_ID))
    try:
        d.wait_for(timeout=MANUAL_WAIT, resource_id=URL_ID)
    except UiTimeout:
        app.tap_in_view(d, regex=MANUAL_RE)
        d.wait_for(timeout=10, resource_id=URL_ID)
    _type_into(d, URL_ID, url)
    _type_into(d, USERNAME_ID, username)
    _type_into(d, PASSWORD_ID, password, secret=True)
    for _ in range(2):
        if d.find(resource_id=DATABASE_ID) is not None:
            break
        app.tap_in_view(d, regex=SYNC_SUMMARY_RE)
        time.sleep(0.8)
    _type_into(d, DATABASE_ID, database)
    app.tap_in_view(d, resource_id=SUBMIT_ID)
    wait_added(ctx)


def ask_sensor(ctx, timeout: float) -> None:
    """Asks the person running the test, in a box (Context.ask), to touch the fingerprint sensor."""
    ctx.ask(
        tr(*TOUCH_SENSOR),
        tr(
            f"l'app demande une empreinte ; attente jusqu'à {timeout:.0f} s",
            f"the app asks for a fingerprint; waiting up to {timeout:.0f} s",
        ),
        console.TOUCH,
    )


def wait_added(ctx, timeout: float = BIOMETRIC_WAIT) -> None:
    """Waits after the submit until the list is back, a native dialog shows, or timeout.

    A dialog is closed with back (its only button is OK) and fails the
    step with its message. A biometric prompt is announced once.
    """
    d = ctx.device
    deadline = time.monotonic() + timeout
    told = False
    while True:
        nodes = d.dump()
        message = find_all(nodes, resource_id="android:id/message")
        if message:
            text = message[0].text
            d.back()
            raise UiError(tr(f"l'app refuse l'ajout : « {text} »", f"the app refused: « {text} »"))
        if not find_all(nodes, resource_id=FORM_ID) and find_all(nodes, resource_id=ADD_LINK_ID):
            return
        if not told and biometric_prompt(nodes):
            ask_sensor(ctx, timeout)
            told = True
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(f"pas de réponse en {timeout:.0f}s : ", f"no answer within {timeout:.0f}s: ") + tr(*TOUCH_SENSOR)
            )
        time.sleep(1)


def probe(d: Device, url: str, username: str, timeout: float = 45) -> tuple[str, str]:
    """Opens the ℹ dialog of (url, username), reads its outcome and closes it.

    Returns ("ok", version) or ("error", message); raises UiTimeout while
    the dialog still loads after timeout seconds, UiError when the row is
    not in the list.
    """
    open_applications(d)
    button = reach(d, lambda nodes: info_button(nodes, url, username), f"ℹ {url} {username}")
    d.tap(button)
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        mark = info_button(nodes, url, username)
        state, text = info_outcome(nodes, mark.index if mark else -1)
        if state in ("ok", "error"):
            break
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(
                    f"le dialogue ℹ charge encore après {timeout:.0f}s",
                    f"the ℹ dialog still loads after {timeout:.0f}s",
                )
            )
        time.sleep(1)
    after = mark.index if mark else -1
    close = [n for n in find_all(nodes, text=INFO_CLOSE, class_name="Button") if n.index > after]
    if close:
        d.tap(close[0])
    return state, text
