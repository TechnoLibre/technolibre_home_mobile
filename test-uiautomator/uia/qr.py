"""The QR code screen of ERPLibre Home (Options › QR code), as uiautomator sees it, and the share sheets.

Labels are the French texts of ``src/i18n/fr.ts``, key in the comment;
the components are under ``src/components/options/qr/`` and the write
wizard is the NFC tool's (``NfcWriteComponent`` with ``medium`` "qr"): its
tiles, footer and gauge are read with the helpers of nfc.

The pure functions (``output_summary``, ``gauge_tiers``,
``share_sheet_buttons``, ``share_sheet_button``, ``wifi_question``,
``history_rows``, ``ssid_field``, ``password_field``) take a dump and
return data; the others drive the phone.

The share sheet (« Partager ce contenu ») is fixed at the bottom of the
window, over the app's navigation bar: its buttons are tapped where the
dump shows them. A share always stops at Android's chooser, which the
scenario closes by back (android.close_share_chooser): nothing leaves the
phone. Nothing here deletes, prints, saves a template or answers
« Inclure ».
"""

from __future__ import annotations

import re
import time

from . import app, nfc
from .device import Device
from .errors import ScenarioSkipped, UiError, UiTimeout
from .lang import tr
from .nodes import Node, find_all

# ── Labels (src/i18n/fr.ts) ──────────────────────────────────────────────

OPTIONS_QR = "QR code"  # options.qr: aria-label of the Options entry; heading.qr
TAB_READ = "Lire"  # qr.tab.read
TAB_GENERATE = "Générer"  # qr.tab.generate
TAB_HISTORY = "Historique"  # qr.tab.history, shown while the history setting is on
SUBMIT = "Afficher le QR code"  # qr.write.show, the wizard's footer button in QR
IMAGE_ACTION = "Depuis une image…"  # qr.image.action, the read panel's image picker
# The QR versions of the gauge (NfcGaugeComponent with medium "qr"), smallest first
GAUGE_TIERS = ("v10 · se lit de loin", "v15", "v20", "v25 · maximum")  # qr.gauge.v10 … v25
GAUGE_CAPACITY_RE = re.compile(r"\d+ o")  # nfc.size_short, the capacity ending a gauge row
WRITER_WIFI = "Wi-Fi"  # nfc.writer.wifi.label, a step-1 tile
WIFI_SSID = "Nom du réseau (SSID)"  # nfc.wifi.ssid, the label wrapping the SSID field
WIFI_PASSWORD = "Mot de passe"  # nfc.wifi.password, the label above the password field
WIFI_SHOW_PASSWORD = "Afficher le mot de passe"  # nfc.wifi.show_password, aria-label of the eye button

# Output (QrOutputComponent)
OUTPUT_READY = "QR code prêt"  # qr.output.ready, its heading and its section's aria-label
OUTPUT_SIZE_RE = re.compile(r"^(?P<label>.+) · (?P<size>\d+) octets$")  # "<label> · nfc.gauge.size"
FULLSCREEN = "Plein écran"  # qr.output.fullscreen
SHARE = "Partager"  # qr.output.share
PRINT = "Imprimer"  # qr.output.print
TO_NFC = "Sur une carte NFC"  # qr.output.to_nfc and card.history.to_nfc
EDIT = "Modifier"  # qr.output.edit
FULL_CLOSE = "Fermer"  # qr.full.close, aria-label of the full screen's ✕
SHARE_FAILED = "Le partage a échoué"  # qr.output.share_failed and card.share.failed

# The share sheet of an output and of a read (card-link dialog)
SHARE_TITLE = "Partager ce contenu"  # card.share.title, also the chooser's title of a text share
SHARE_IMAGE = "En image QR"  # card.share.image
SHARE_TEXT = "En texte"  # card.share.text
SHARE_CANCEL = "Annuler"  # card.share.cancel
SHARE_BUTTONS = (SHARE_CANCEL, SHARE_IMAGE, SHARE_TEXT)  # in the sheet's order

# The Wi-Fi password question (Dialog.confirm), native
WIFI_INCLUDE_TITLE = "Inclure le mot de passe Wi-Fi ?"  # card.wifi.include_title
WIFI_INCLUDE_MESSAGE = (  # card.wifi.include_message
    "Le texte de {ssid} peut contenir son mot de passe : quiconque le lit peut rejoindre le réseau."
)
WIFI_INCLUDE = "Inclure"  # card.wifi.include_yes, the positive button
WIFI_LEAVE_OUT = "Retirer"  # card.wifi.include_no, the negative button
DIALOG_TITLE = "android:id/alertTitle"
DIALOG_NEGATIVE = "android:id/button2"

# History (NfcHistoryComponent, shared with the NFC tool)
BADGE_MADE = "QR généré"  # card.badge.qr_made
BADGE_READ = "QR lu"  # card.badge.qr_read
FILTER_ALL = "Tout"  # card.filter.all, the first chip above the rows

#: Seconds the output is waited for once « Afficher le QR code » is tapped (the PNG is drawn).
RENDER_TIMEOUT = 15.0


# ── Pure helpers ─────────────────────────────────────────────────────────


def output_summary(nodes: list[Node]) -> tuple[str, int] | None:
    """(label, size in bytes) of the output's summary line « <label> · N octets », or None without one."""
    for n in nodes:
        m = OUTPUT_SIZE_RE.match(n.text)
        if m:
            return m.group("label"), int(m.group("size"))
    return None


def gauge_tiers(nodes: list[Node]) -> list[tuple[bool, str]]:
    """The QR versions of the gauge, in order: (holds the text, label), from rows « ✓v10 · se lit de loin213 o ».

    A row is one node: its mark (✓ or ✕), its label and its capacity run
    together, so a row is recognised by a label of GAUGE_TIERS between the
    mark and a capacity (GAUGE_CAPACITY_RE).
    """
    rows = []
    for n in nodes:
        mark, rest = n.text[:1], n.text[1:].lstrip()
        if mark not in ("✓", "✕"):
            continue
        for label in GAUGE_TIERS:
            if rest.startswith(label) and GAUGE_CAPACITY_RE.fullmatch(rest[len(label) :].strip()):
                rows.append((mark == "✓", label))
                break
    return rows


def share_sheet_buttons(nodes: list[Node]) -> list[str]:
    """The labels of the share sheet's buttons, in order, read after its heading SHARE_TITLE; [] without the sheet."""
    heading = [n for n in nodes if n.text == SHARE_TITLE and n.package == app.PACKAGE]
    if not heading:
        return []
    return [
        n.text for n in nodes[heading[0].index + 1 :] if n.class_name.endswith("Button") and n.text in SHARE_BUTTONS
    ]


def share_sheet_button(nodes: list[Node], label: str) -> Node | None:
    """The button reading label in the share sheet (after its heading SHARE_TITLE), or None."""
    heading = [n for n in nodes if n.text == SHARE_TITLE and n.package == app.PACKAGE]
    if not heading:
        return None
    for n in nodes[heading[0].index + 1 :]:
        if n.class_name.endswith("Button") and n.text == label:
            return n
    return None


def wifi_question(nodes: list[Node]) -> tuple[str, str] | None:
    """(title, message) of the native Wi-Fi password question when the dump shows it, else None."""
    title = find_all(nodes, resource_id=DIALOG_TITLE)
    if not title or title[0].text != WIFI_INCLUDE_TITLE:
        return None
    message = find_all(nodes, resource_id=nfc.DIALOG_MESSAGE)
    return title[0].text, message[0].text if message else ""


def history_rows(nodes: list[Node], badge: str, title: str) -> list[Node]:
    """The history entry buttons carrying badge and title, in order.

    An entry is one button whose text joins its date, its badge and its
    title (``nfc-history__entry``): both are looked for inside it.
    """
    return [n for n in nodes if n.class_name.endswith("Button") and badge in n.text and title in n.text]


# ── Navigation ───────────────────────────────────────────────────────────


def open_screen(d: Device, home: list[Node] | None = None) -> list[Node]:
    """Options › QR code, until its tabs show; returns that dump.

    home: the home screen's dump just read, if any (see nfc.open_options).
    """
    app.tap_in_view(d, nodes=nfc.open_options(d, home), desc=OPTIONS_QR)
    return d.wait_dump(timeout=10, text=TAB_GENERATE)


def open_generator(d: Device, writer: str, home: list[Node] | None = None) -> list[Node]:
    """From anywhere: the QR screen, Générer, the writer's tile, Continuer; returns step 2's dump.

    The tile is found by its label at the head of the button's text
    (nfc.writer_tile) and tapped once above the wizard's footer.
    """
    tabs = open_screen(d, home)
    d.tap(find_all(tabs, text=TAB_GENERATE)[0])
    question = d.wait_dump(timeout=10, text=nfc.WIZARD_QUESTION)
    nfc.tap_found(d, lambda nodes: nfc.writer_tile(nodes, writer), writer, nodes=question)
    d.tap(d.wait_for(timeout=10, text=nfc.CONTINUE, enabled=True))
    return d.wait_dump(timeout=10, text=SUBMIT)


def fill_wifi(d: Device, ssid: str, password: str, nodes: list[Node] | None = None) -> None:
    """Types ssid and password (ASCII) into the Wi-Fi editor of step 2, both read back, keyboard closed.

    The password is shown first by its eye button (WIFI_SHOW_PASSWORD), so
    the field reads it back like any text: the password a scenario types
    is an invented test value, never a secret of the configuration.
    """
    if nodes is None or _edit(nodes, 1) is None:
        nodes = d.wait_dump(timeout=10, class_name="EditText")
    nfc.tap_found(d, ssid_field, WIFI_SSID, nodes=nodes)
    d.type_checked(ssid, ssid_field)
    d.hide_keyboard()
    nfc.tap_found(d, lambda ns: next(iter(find_all(ns, desc=WIFI_SHOW_PASSWORD)), None), WIFI_SHOW_PASSWORD)
    nfc.tap_found(d, password_field, WIFI_PASSWORD)
    d.type_checked(password, password_field)
    d.hide_keyboard()


def _edit(nodes: list[Node], k: int) -> Node | None:
    """The k-th EditText of the dump, or None."""
    edits = [n for n in nodes if n.class_name.endswith("EditText")]
    return edits[k] if len(edits) > k else None


def ssid_field(nodes: list[Node]) -> Node | None:
    """The SSID field of the Wi-Fi editor: the first EditText after its label WIFI_SSID."""
    return _after(nodes, WIFI_SSID)


def password_field(nodes: list[Node]) -> Node | None:
    """The password field of the Wi-Fi editor: the first EditText after its label WIFI_PASSWORD."""
    return _after(nodes, WIFI_PASSWORD)


def _after(nodes: list[Node], label: str) -> Node | None:
    """The first EditText after the first node whose text is label, or None."""
    heads = [n for n in nodes if n.text == label]
    if not heads:
        return None
    for n in nodes[heads[0].index + 1 :]:
        if n.class_name.endswith("EditText"):
            return n
    return None


def show(d: Device) -> list[Node]:
    """Taps « Afficher le QR code » and waits for the output « QR code prêt »; returns its dump."""
    nfc.tap_found(d, lambda nodes: _enabled_button(nodes, SUBMIT), SUBMIT)
    return d.wait_dump(timeout=RENDER_TIMEOUT, text=OUTPUT_READY)


def _enabled_button(nodes: list[Node], label: str) -> Node | None:
    found = [n for n in find_all(nodes, text=label, class_name="Button") if n.enabled]
    return found[0] if found else None


def open_fullscreen(d: Device) -> None:
    """« Plein écran », then the layer's ✕ (FULL_CLOSE) waited for."""
    app.tap_in_view(d, text=FULLSCREEN, class_name="Button")
    d.wait_for(timeout=10, desc=FULL_CLOSE, class_name="Button")


def close_fullscreen(d: Device) -> None:
    """The full screen's ✕, then the output's « Plein écran » shown again."""
    d.tap(d.wait_for(timeout=10, desc=FULL_CLOSE, class_name="Button"))
    d.wait_gone(timeout=10, desc=FULL_CLOSE, class_name="Button")
    d.wait_for(timeout=10, text=FULLSCREEN, class_name="Button")


def open_share_sheet(d: Device, label: str = SHARE) -> list[Node]:
    """Taps the share button reading label (the output's « Partager », a read's « Partager… »).

    Returns the dump that shows the sheet's buttons.
    """
    app.tap_in_view(d, text=label, class_name="Button")
    deadline = time.monotonic() + 10
    while True:
        nodes = d.dump()
        if share_sheet_buttons(nodes):
            return nodes
        if time.monotonic() > deadline:
            raise UiTimeout(tr(f"feuille « {SHARE_TITLE} » absente", f"sheet « {SHARE_TITLE} » missing"))
        time.sleep(0.3)


def tap_sheet(d: Device, label: str) -> None:
    """Taps the share sheet's button reading label, then waits for the sheet to close.

    The sheet is fixed at the bottom of the window, over the app's
    navigation bar: its buttons are tapped where the dump shows them,
    without scrolling.
    """
    button = share_sheet_button(d.dump(), label)
    if button is None or not button.visible:
        raise UiError(tr(f"bouton « {label} » absent de la feuille", f"button « {label} » missing from the sheet"))
    d.tap(button)
    deadline = time.monotonic() + 10
    while share_sheet_buttons(d.dump()):
        if time.monotonic() > deadline:
            raise UiTimeout(tr(f"feuille « {SHARE_TITLE} » encore ouverte", f"sheet « {SHARE_TITLE} » still open"))
        time.sleep(0.3)


def leave_out_password(d: Device, ssid: str | None = None, timeout: float = 10) -> str:
    """Answers the Wi-Fi password question by « Retirer »; returns its message.

    With ssid, the message must be the one naming that network
    (WIFI_INCLUDE_MESSAGE). The negative button is found by its id and
    its text both; any other dialog is cancelled by back and raises
    UiError.
    """
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        asked = wifi_question(nodes)
        if asked is not None:
            break
        if find_all(nodes, resource_id=nfc.DIALOG_MESSAGE):
            text = find_all(nodes, resource_id=nfc.DIALOG_MESSAGE)[0].text
            d.back()
            raise UiError(tr(f"dialogue inattendu : « {text} »", f"unexpected dialog: « {text} »"))
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(f"question « {WIFI_INCLUDE_TITLE} » absente", f"question « {WIFI_INCLUDE_TITLE} » missing")
            )
        time.sleep(0.3)
    message = asked[1]
    if ssid is not None and message != WIFI_INCLUDE_MESSAGE.format(ssid=ssid):
        d.back()
        raise UiError(
            tr(
                f"question sans le réseau « {ssid} » : « {message} »",
                f"question without the network « {ssid} »: « {message} »",
            )
        )
    # Android draws a dialog's buttons in capitals (« RETIRER »)
    button = [n for n in find_all(nodes, resource_id=DIALOG_NEGATIVE) if n.text.upper() == WIFI_LEAVE_OUT.upper()]
    if not button:
        d.back()
        raise UiError(tr(f"bouton « {WIFI_LEAVE_OUT} » absent", f"button « {WIFI_LEAVE_OUT} » missing"))
    d.tap(button[0])
    return message


def open_history(d: Device) -> list[Node]:
    """In the QR screen: the « Historique » tab; ScenarioSkipped when the history setting is off. Returns its dump."""
    tab = d.find(text=TAB_HISTORY)
    if tab is None:
        raise ScenarioSkipped(tr("historique désactivé dans Réglages NFC", "history turned off in the NFC settings"))
    d.tap(tab)
    return d.wait_dump(timeout=10, text=FILTER_ALL)
