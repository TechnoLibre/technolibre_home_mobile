"""The QR code generator: a text and a Wi-Fi network made into QR codes, their outputs and the history.

Each check starts from the home screen (Options › QR code › Générer) and
may fail alone:

- ``texte_jauge_plein_ecran``: Texte, the text ``UIA QR <stamp>`` typed:
  the gauge « Place utilisée » shows its size in bytes and the QR
  versions (« v10 · se lit de loin » first); « Afficher le QR code »
  shows « QR code prêt » with the summary « Texte · N octets »;
  « Plein écran » opens the layer, its ✕ closes it and the output is
  back;
- ``partager_annuler``: the same text, « Partager » opens the sheet
  « Partager ce contenu » with « Annuler », « En image QR » and « En
  texte », in that order; « Annuler » closes it, Android's share chooser
  never shows;
- ``wifi_texte_sans_mot_de_passe``: Wi-Fi, the network
  ``UIA-QR-<stamp>`` and an invented password, shown by the eye button
  so it reads back; « Partager » › « En texte » asks « Inclure le mot de
  passe Wi-Fi ? » naming that network; « Retirer », then Android's share
  chooser shows and is closed by back (nothing is shared); the output
  shows no « Le partage a échoué »;
- ``historique_qr_genere``: the « Historique » tab lists a « QR généré »
  row for the text and one for the network of this run. Skipped when
  the history is off in Réglages NFC, or when the checks that made them
  did not pass.

Writes: on the phone, the « QR généré » history rows of this run, kept
(the history is never emptied, no row is deleted). No share reaches
another app, nothing is printed, no template is saved, nothing goes to a
server.
"""

from __future__ import annotations

import time

from uia import android, app, nfc, qr
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr
from uia.runner import PASS

NAME = "qr_generate"
TITLE = ("Générer des QR codes", "Generate QR codes")

CHECKS = (
    "texte_jauge_plein_ecran",
    "partager_annuler",
    "wifi_texte_sans_mot_de_passe",
    "historique_qr_genere",
)
#: The test password of the Wi-Fi network: invented, typable, at least 8 characters (WPA).
WIFI_PASSWORD = "uia-test-pass-7"


def stamp() -> str:
    return time.strftime("%Y%m%d-%H%M%S")


class QrRun:
    """The texts one run makes into QR codes, unique to the second."""

    def __init__(self, ctx):
        self.ctx = ctx
        moment = stamp()
        self.text = f"UIA QR {moment}"
        self.ssid = f"UIA-QR-{moment}"

    def text_output(self) -> list:
        """From home: Générer › Texte, self.text typed, the gauge read, the output shown; returns its dump."""
        d = self.ctx.device
        step2 = qr.open_generator(d, nfc.WRITER_TEXT, home=app.reset_to_home(d))
        nfc.type_card_text(d, self.text, step2)
        return qr.show(d)

    def text_gauge_fullscreen(self) -> None:
        """The gauge with its size and versions, the output's summary, the full screen opened and closed."""
        ctx, d = self.ctx, self.ctx.device
        step2 = qr.open_generator(d, nfc.WRITER_TEXT, home=app.reset_to_home(d))
        nfc.type_card_text(d, self.text, step2)
        nfc.bring_into_view(d, nfc.gauge, nfc.GAUGE_TITLE)
        nodes = d.dump()
        size = nfc.gauge_size(nodes)
        if size is None:
            raise UiError(tr("jauge sans taille", "gauge without its size"))
        tiers = qr.gauge_tiers(nodes)
        if [label for _, label in tiers] != list(qr.GAUGE_TIERS) or not tiers[0][0]:
            raise UiError(tr(f"versions de la jauge : {tiers}", f"gauge versions: {tiers}"))
        ctx.log(tr(f"jauge : {size}, {qr.GAUGE_TIERS[0]} ✓", f"gauge: {size}, {qr.GAUGE_TIERS[0]} ✓"))
        output = qr.show(d)
        summary = qr.output_summary(output)
        if summary != (f"{nfc.WRITER_TEXT} · {self.text}", len(self.text)):
            raise UiError(tr(f"résumé de la sortie : {summary}", f"output summary: {summary}"))
        ctx.log(
            tr(
                f"« {qr.OUTPUT_READY} » : {summary[0]} · {summary[1]} octets",
                f"« {qr.OUTPUT_READY} »: {summary[0]} · {summary[1]} bytes",
            )
        )
        qr.open_fullscreen(d)
        qr.close_fullscreen(d)

    def share_cancel(self) -> None:
        """« Partager » shows the sheet's three buttons in order; « Annuler » closes it, no chooser."""
        ctx, d = self.ctx, self.ctx.device
        self.text_output()
        sheet = qr.open_share_sheet(d)
        buttons = qr.share_sheet_buttons(sheet)
        if buttons != list(qr.SHARE_BUTTONS):
            qr.tap_sheet(d, qr.SHARE_CANCEL)
            raise UiError(tr(f"boutons de la feuille : {buttons}", f"sheet buttons: {buttons}"))
        qr.tap_sheet(d, qr.SHARE_CANCEL)
        nodes = d.dump()
        if android.is_share_chooser(nodes):
            android.close_share_chooser(d)
            raise UiError(tr("« Annuler » a ouvert le choix de partage", "« Annuler » opened the share chooser"))
        if not app.mounted(nodes) or not any(n.text == qr.FULLSCREEN for n in nodes):
            raise UiError(tr("la sortie n'est pas revenue", "the output did not come back"))
        ctx.log(
            tr(
                f"feuille : {', '.join(buttons)} ; fermée par « Annuler »",
                f"sheet: {', '.join(buttons)}; closed by « Annuler »",
            )
        )

    def wifi_text_without_password(self) -> None:
        """A Wi-Fi QR code shared as text asks the password question; « Retirer », then the chooser closed by back."""
        ctx, d = self.ctx, self.ctx.device
        step2 = qr.open_generator(d, qr.WRITER_WIFI, home=app.reset_to_home(d))
        qr.fill_wifi(d, self.ssid, WIFI_PASSWORD, step2)
        output = qr.show(d)
        summary = qr.output_summary(output)
        if summary is None or summary[0] != f"{qr.WRITER_WIFI} · {self.ssid}":
            raise UiError(tr(f"résumé de la sortie : {summary}", f"output summary: {summary}"))
        ctx.log(
            tr(
                f"« {qr.OUTPUT_READY} » : {summary[0]} · {summary[1]} octets",
                f"« {qr.OUTPUT_READY} »: {summary[0]} · {summary[1]} bytes",
            )
        )
        qr.open_share_sheet(d)
        qr.tap_sheet(d, qr.SHARE_TEXT)
        message = qr.leave_out_password(d, self.ssid)
        ctx.log(
            tr(
                f"question : « {message} » → « {qr.WIFI_LEAVE_OUT} »",
                f"question: « {message} » → « {qr.WIFI_LEAVE_OUT} »",
            )
        )
        shown = android.close_share_chooser(d)
        preview = android.share_preview(shown)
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
        nodes = d.wait_dump(timeout=10, text=qr.FULLSCREEN, class_name="Button")
        if any(n.text == qr.SHARE_FAILED for n in nodes):
            raise UiError(tr(f"la sortie affiche « {qr.SHARE_FAILED} »", f"the output shows « {qr.SHARE_FAILED} »"))

    def history(self) -> None:
        """The history lists one « QR généré » row for the text and one for the network."""
        ctx, d = self.ctx, self.ctx.device
        made = [r.name for r in ctx.results if r.status == PASS]
        wanted = []
        if "texte_jauge_plein_ecran" in made or "partager_annuler" in made:
            wanted.append(self.text)
        if "wifi_texte_sans_mot_de_passe" in made:
            wanted.append(self.ssid)
        if not wanted:
            raise ScenarioSkipped(tr("aucun QR code fait par ce lancement", "no QR code made by this run"))
        qr.open_screen(d, app.reset_to_home(d))
        qr.open_history(d)
        for title in wanted:
            try:
                nfc.bring_into_view(
                    d, lambda nodes, t=title: next(iter(qr.history_rows(nodes, qr.BADGE_MADE, t)), None), title
                )
            except UiError as exc:
                raise UiError(
                    tr(
                        f"pas de ligne « {qr.BADGE_MADE} » pour « {title} »",
                        f"no « {qr.BADGE_MADE} » row for « {title} »",
                    )
                ) from exc
            ctx.log(tr(f"ligne « {qr.BADGE_MADE} » : « {title} »", f"« {qr.BADGE_MADE} » row: « {title} »"))


def run(ctx) -> None:
    state = QrRun(ctx)
    steps = (state.text_gauge_fullscreen, state.share_cancel, state.wifi_text_without_password, state.history)
    for name, step in zip(CHECKS, steps, strict=True):
        ctx.check(name, step)
