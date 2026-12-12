"""Write a Wi-Fi network on a test NFC card, read it back, then use the actions of the read.

SEMI-AUTOMATIC, like nfc_card, whose steps, prompts and gate it shares: a
person holds a test NFC card against the phone when the terminal asks.
run.py runs it only when it is named (``run.py nfc_read_actions``), AND
when UIA_NFC_CARD reads as on; otherwise every check is skipped with the
reason. Each step runs only when the previous one passed.

- ``preparer_carte`` (0): REMOVE, then Enter (nfc_card.CardRun.prepare);
- ``ecrire_wifi`` (a): the app force-stopped and started again on its
  home screen, then Options › Cartes NFC › Écrire › Wi-Fi: the network
  ``UIA-NFC-<stamp>`` and the invented password WIFI_PASSWORD, shown by
  the eye button so it reads back; « Écrire sur la carte » asks « Secrets
  sur la carte », accepted only when its message names the Wi-Fi password
  and nothing else; PUT until « Carte écrite et vérifiée », REMOVE and
  Enter, « Terminé » (nfc_card.CardRun.wait_written);
- ``lire_carte`` (b): the tool's « Lire » tab; PUT, until the read shows
  « Dernière carte lue » with that network; then REMOVE and Enter, so no
  read of the card comes in while the next steps tap the read view;
- ``partager_sans_mot_de_passe`` (c): the read offers « Partager… » and
  « Générer un QR », and not « Sur une carte NFC » (the NFC screen keeps
  that action for the QR screen and the history: canToNfc); « Partager… »
  opens the sheet « Annuler », « En image QR », « En texte »; « En texte »
  asks « Inclure le mot de passe Wi-Fi ? » naming the network,
  « Retirer », and Android's share chooser is closed by back; its preview,
  when it shows one, holds the network and not the password;
- ``generer_un_qr`` (d): « Générer un QR » opens the QR screen on Générer
  with the Wi-Fi editor filled with the network; « Afficher le QR code »
  shows the output, whose « Sur une carte NFC » is offered (not tapped).

Writes: the Wi-Fi network on the card (its earlier content is replaced);
on the phone, the read in the NFC history and one « QR généré » row, both
kept. The card is never locked nor erased, nothing is shared, nothing goes
to a server. Never tapped: « Se connecter », « Copier le mot de passe »,
« Effacer une carte », « Verrouiller cette carte », « Inclure ».
"""

from __future__ import annotations

import time
from typing import Callable

from . import nfc_card
from uia import android, app, nfc, qr
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr
from uia.nodes import Node, find_all
from uia.runner import PASS

NAME = "nfc_read_actions"
TITLE = ("Actions d'une carte lue, semi-automatique", "Actions of a card read, semi-automatic")
#: run.py runs this scenario only when it is named.
SEMI_AUTOMATIC = True
CHECKS = ("preparer_carte", "ecrire_wifi", "lire_carte", "partager_sans_mot_de_passe", "generer_un_qr")
#: The test password written with the network: invented, typable, at least 8 characters (WPA).
WIFI_PASSWORD = "uia-nfc-pass-7"

READ_TITLE = "Dernière carte lue"  # nfc.read.title, the aria-label of the read's section
READ_SHARE = "Partager…"  # card.read.share
READ_TO_QR = "Générer un QR"  # card.read.to_qr
WIFI_SECRET = "mot de passe Wi-Fi"  # card.wifi.secret, the name of the Wi-Fi password in a secret warning
SECRET_WARNING = (  # nfc.secret_warning, before an NFC write holding a secret
    "Ce contenu semble contenir des secrets : {keys}. Quiconque approche la carte peut les lire. Continuer ?"
)

PROMPT_READ = (
    ("Posez la carte au dos du téléphone", "Lay the card on the back of the phone"),
    (
        f"L'outil NFC doit la lire : « {READ_TITLE} » montre le réseau.",
        f"The NFC tool must read it: « {READ_TITLE} » shows the network.",
    ),
)
PROMPT_READ_DONE = (
    ("Retirez la carte : vous n'en avez plus besoin", "Take the card off: it is no longer needed"),
    ("Appuyez sur Entrée une fois la carte retirée.", "Press Enter once the card is off."),
)


def read_shown(nodes: list[Node], ssid: str) -> bool:
    """Whether the dump shows the read of a card holding ssid: a non-field node reading ssid, and « Générer un QR ».

    The write panel stays in the page, hidden, its SSID field holding the
    same network: a field never counts.
    """
    named = [n for n in nodes if n.text == ssid and not n.class_name.endswith("EditText")]
    return bool(named) and bool(find_all(nodes, text=READ_TO_QR, class_name="Button"))


class WifiCardRun(nfc_card.CardRun):
    """nfc_card's steps 0 and a, writing a Wi-Fi network instead of a text, then the read and its actions."""

    def __init__(self, ctx):
        super().__init__(ctx)
        self.text = f"UIA-NFC-{time.strftime('%Y%m%d-%H%M%S')}"

    @property
    def ssid(self) -> str:
        return self.text

    def fill(self, home: list[Node]) -> None:
        """Écrire › Wi-Fi, the network and the test password typed, from the home screen's dump."""
        d = self.ctx.device
        nfc.open_tool(d, home=home)
        qr.fill_wifi(d, self.ssid, WIFI_PASSWORD, nfc.open_writer(d, qr.WRITER_WIFI))

    def arm(self) -> None:
        """« Écrire sur la carte », then the approach screen.

        The secret warning that comes first is accepted only when it names
        the Wi-Fi password alone (nfc.confirm_dialog cancels any other).
        """
        d = self.ctx.device
        app.tap_in_view(d, text=nfc.SUBMIT)
        nfc.confirm_dialog(d, SECRET_WARNING.format(keys=WIFI_SECRET))
        nfc.wait_approach(d)

    @nfc_card.card_off_on_failure
    @nfc_card.bounded
    def read(self) -> None:
        """Step b: « Lire », the card laid until its read shows the network; then REMOVE and Enter."""
        ctx, d = self.ctx, self.ctx.device
        d.tap(d.wait_for(timeout=10, text=nfc.PANEL_READ))
        nfc_card.prompt(ctx, PROMPT_READ)

        def poll() -> list[Node] | None:
            nodes = self.screen()
            return nodes if nodes is not None and read_shown(nodes, self.ssid) else None

        nfc_card.wait_card(ctx, tr("b (lecture)", "b (read)"), f"« {READ_TITLE} » : « {self.ssid} »", poll)
        ctx.log(tr(f"✅ carte lue : « {self.ssid} »", f"✅ card read: « {self.ssid} »"))
        nfc_card.prompt(ctx, PROMPT_READ_DONE, None, nfc_card.REMOVE)
        nfc_card.wait_enter(ctx)

    @nfc_card.bounded
    def share(self) -> None:
        """Step c: the read's actions, then « Partager… » › « En texte » › « Retirer », the chooser closed by back."""
        ctx, d = self.ctx, self.ctx.device
        nfc.scroll_into_view(d, READ_SHARE, text=READ_SHARE, class_name="Button")
        nodes = d.dump()
        if not find_all(nodes, text=READ_TO_QR, class_name="Button"):
            raise UiError(tr(f"« {READ_TO_QR} » absent de la lecture", f"« {READ_TO_QR} » missing from the read"))
        if find_all(nodes, text=qr.TO_NFC, class_name="Button"):
            raise UiError(
                tr(
                    f"« {qr.TO_NFC} » offert sur l'écran NFC lui-même",
                    f"« {qr.TO_NFC} » offered on the NFC screen itself",
                )
            )
        sheet = qr.open_share_sheet(d, READ_SHARE)
        buttons = qr.share_sheet_buttons(sheet)
        if buttons != list(qr.SHARE_BUTTONS):
            qr.tap_sheet(d, qr.SHARE_CANCEL)
            raise UiError(tr(f"boutons de la feuille : {buttons}", f"sheet buttons: {buttons}"))
        qr.tap_sheet(d, qr.SHARE_TEXT)
        message = qr.leave_out_password(d, self.ssid)
        ctx.log(
            tr(
                f"question : « {message} » → « {qr.WIFI_LEAVE_OUT} »",
                f"question: « {message} » → « {qr.WIFI_LEAVE_OUT} »",
            )
        )
        preview = android.share_preview(android.close_share_chooser(d))
        ctx.log(
            tr(
                f"choix de partage fermé par retour ; aperçu : {preview!r}",
                f"share chooser closed by back; preview: {preview!r}",
            )
        )
        if WIFI_PASSWORD in preview:
            raise UiError(tr("le texte partagé garde le mot de passe", "the shared text keeps the password"))
        if preview and self.ssid not in preview:
            raise UiError(
                tr(
                    f"le texte partagé n'a pas le réseau : {preview!r}",
                    f"the shared text lacks the network: {preview!r}",
                )
            )

    @nfc_card.bounded
    def to_qr(self) -> None:
        """Step d: « Générer un QR » opens the QR generator on the network; its output offers « Sur une carte NFC »."""
        ctx, d = self.ctx, self.ctx.device
        app.tap_in_view(d, text=READ_TO_QR, class_name="Button")
        nodes = d.wait_dump(timeout=10, text=qr.SUBMIT)
        field = qr.ssid_field(nodes)
        if field is None or field.text != self.ssid:
            raise UiError(
                tr(
                    f"le générateur ne reprend pas le réseau : {field.text if field else None!r}",
                    f"the generator does not take the network: {field.text if field else None!r}",
                )
            )
        output = qr.show(d)
        ctx.log(
            tr(
                f"« {qr.OUTPUT_READY} » : {qr.output_summary(output)}",
                f"« {qr.OUTPUT_READY} »: {qr.output_summary(output)}",
            )
        )
        offered = nfc.scroll_into_view(d, qr.TO_NFC, text=qr.TO_NFC, class_name="Button")
        if not offered.enabled:
            raise UiError(tr(f"« {qr.TO_NFC} » désactivé", f"« {qr.TO_NFC} » disabled"))


def run(ctx) -> None:
    if not nfc_card.enabled(ctx.config):

        def skip() -> None:
            raise ScenarioSkipped(tr(*nfc_card.GATE))

        for name in CHECKS:
            ctx.check(name, skip)
        return
    state = WifiCardRun(ctx)
    steps = dict(zip(CHECKS, (state.prepare, state.write, state.read, state.share, state.to_qr), strict=True))

    def after(previous: str, fn: Callable[[], None]) -> Callable[[], None]:
        def call() -> None:
            if not any(r.name == previous and r.status == PASS for r in ctx.results):
                raise ScenarioSkipped(tr(f"{previous} n'a pas réussi", f"{previous} did not pass"))
            fn()

        return call

    ctx.check(CHECKS[0], steps[CHECKS[0]])
    for previous, name in zip(CHECKS, CHECKS[1:]):
        ctx.check(name, after(previous, steps[name]))
