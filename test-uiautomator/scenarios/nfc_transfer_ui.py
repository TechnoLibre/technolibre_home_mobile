"""The screens of the file transfer by NFC: Options row, hub, receive, settings, send.

Checks only what the Vitest suite cannot see, on a real WebView and the
real transfer plugin; no NFC exchange is made. Each check starts from the
home screen and may fail alone:

- ``options_ligne_et_hub``: Options searched for SEARCH, the row
  « Transfert NFC » opens the hub, which shows « Recevoir » and
  « Envoyer un fichier » once its status is read;
- ``recevoir_attend_puis_annuler``: « Recevoir » shows the receive screen
  waiting for a sender (APPROACH), still shown RECEIVE_SETTLE seconds
  later: the screen shows APPROACH from its first frame, before
  startReceive answers, so only a text that stays proves that receiving
  started. Back then leaves the screen, which stops reader mode. Keep
  other phones away while it runs: a sending phone touched in those
  seconds would offer its file;
- ``reglages_par_defaut``: the hub's ⚙ opens the transfer settings, whose
  two sizes read THRESHOLD_DEFAULT and MAX_DEFAULT (read, never changed).
  The defaults themselves are pinned by Vitest (nfcTransferSettings.test.ts):
  this check proves that both selects show a size on a real WebView. A
  size that reads another choice is skipped, since it cannot be told from
  the phone's own setting, as is a select whose value the dump does not
  expose;
- ``envoyer_sans_fichier``: « Envoyer un fichier » offers « Choisir une
  image ou une musique »; touched, Android's document picker opens in
  front of the app and is dismissed by back, pressed until the send
  screen is in front again (close_picker), which picks nothing.

Without NFC, with NFC off, off Android or in a ``-PnoNfcTransfer`` build,
the hub shows a note instead of its buttons: the checks that need them
are skipped with that note, and nothing is switched on. Android 7 to 9
asks the storage permission when the receive screen opens: the request is
dismissed by back and the check skipped, so no permission is granted.

The exchanges between two phones are MANUAL lines, the list to run by
hand on two phones. Writes nothing; nothing goes to a server.
"""

from __future__ import annotations

import re
import time

from uia import android, app, options
from uia.device import PACKAGE
from uia.errors import ScenarioSkipped, UiError, UiTimeout
from uia.lang import tr
from uia.nodes import Node, find_all

NAME = "nfc_transfer_ui"
TITLE = ("Écrans du transfert NFC", "NFC transfer screens")

# ── Labels (src/i18n/fr.ts) and ids (src/components/nfc_transfer/) ──────

OPTIONS_ROW = "Transfert NFC"  # options.nfc_transfer: the row link's content-desc
ROW_ID = "nfc-transfer"  # the Options row's id (optionsRegistry.ts)
SEARCH = "transfert"  # a word of options.nfc_transfer and options.keywords.nfc-transfer, ASCII
RECEIVE = "Recevoir"  # nfc_transfer.receive
SEND = "Envoyer un fichier"  # nfc_transfer.send
APPROACH = "Approchez le dos de ce téléphone de celui qui envoie."  # nfc_transfer.receive.approach
PICK = "Choisir une image ou une musique"  # nfc_transfer.send.pick
NO_HCE = "Ce téléphone peut recevoir mais pas envoyer par NFC."  # nfc_transfer.no_hce
NO_PICKER = "Aucun sélecteur de fichiers sur ce téléphone."  # nfc_transfer.failure.no_picker
#: The hub's notes shown instead of its buttons: nfc_transfer.android_only,
#: .removed, .nfc_unsupported, .nfc_off (a refused status shows the same
#: texts through nfc_transfer.failure.*).
HUB_NOTES = (
    "Le transfert NFC demande Android.",
    "Retiré de cette version.",
    "Ce téléphone n'a pas de NFC.",
    "Le NFC est désactivé.",
)
#: The defaults of transferSettings.ts as formatBytes writes them in French,
#: its no-break space read as a plain one.
THRESHOLD_DEFAULT = "1 Mo"
MAX_DEFAULT = "50 Mo"

HUB_ID = "nfc-transfer-hub-component"
SETTINGS_ID = "nfc-transfer-settings"  # the hub's ⚙
RECEIVE_ID = "nfc-transfer-receive"
SEND_ID = "nfc-transfer-send"
RECEIVE_SCREEN_ID = "nfc-transfer-receive-component"
SEND_SCREEN_ID = "nfc-transfer-send-component"
PICK_ID = "nfc-transfer-pick"
THRESHOLD_ID = "nfc-transfer-threshold"
MAX_ID = "nfc-transfer-max"

#: A size as formatBytes writes it in French: whole Ko, Mo with at most one decimal.
SIZE_RE = re.compile(r"(?<![\d,])\d+(?:,\d)? (?:o|Ko|Mo|Go)(?!\w)")

#: Seconds the hub is polled for its buttons or a note once it shows (getStatus answers first).
HUB_WAIT = 10.0
#: Seconds a screen of the transfer is waited for after a tap.
SCREEN_WAIT = 10.0
#: Seconds Android's document picker is waited for after « Choisir une image ou une musique ».
PICKER_WAIT = 10.0
#: Seconds APPROACH must stay on screen once shown: startReceive asks the
#: storage permission (Android 7 to 9) or fails within them.
RECEIVE_SETTLE = 2.0
#: Back presses close_picker makes at most: one per folder of the picker's restored stack.
PICKER_BACKS = 6
#: Seconds the app is waited for after each of those presses.
PICKER_BACK_WAIT = 2.0

#: The windows that may come in front of the app and are no file picker:
#: a permission request, a system dialog, the status bar or a heads-up notification.
SYSTEM_PACKAGES = android.PERMISSION_PACKAGES | {"android", "com.android.systemui"}
#: Android's document picker (DocumentsUI), as AOSP and Google builds name it.
DOCUMENTS_UI = frozenset({"com.android.documentsui", "com.google.android.documentsui"})

#: The checks, in order.
CHECKS = (
    "options_ligne_et_hub",
    "recevoir_attend_puis_annuler",
    "reglages_par_defaut",
    "envoyer_sans_fichier",
)

#: The exchanges between two phones, left to a person: the first block on
#: any two phones with NFC, the second on Android 10 or later for Wi-Fi Direct
#: and the reasons a large file stays on NFC, the third for « Ouvrir » and the
#: transfer history.
MANUAL = (
    (
        "Deux téléphones : une photo JPEG d'environ 100 Ko envoyée puis reçue ; le fichier est dans "
        "Images › ERPLibre › Reçus et les deux téléphones vibrent à la fin",
        "Two phones: a JPEG photo of about 100 KB sent then received; the file is in "
        "Pictures › ERPLibre › Reçus and both phones vibrate at the end",
    ),
    (
        "Une musique MP3 d'environ 1 Mo : le débit et le temps restant affichés sont plausibles",
        "An MP3 song of about 1 MB: the rate and the time left shown are plausible",
    ),
    (
        "Téléphones éloignés vers 50 %, puis rapprochés : le transfert reprend et le fichier reçu s'ouvre",
        "Phones parted at about 50 %, then held together again: the transfer resumes and the file received opens",
    ),
    (
        "« Refuser » sur le récepteur : rien n'est enregistré et l'émetteur dit que le fichier est refusé",
        "« Refuser » on the receiver: nothing is saved and the sender says the file was refused",
    ),
    (
        "« Vérifier l'appareil » activé sur les deux : les deux codes sont égaux et l'envoi attend « Code identique »",
        "« Vérifier l'appareil » on for both: the two codes are equal and sending waits for « Code identique »",
    ),
    (
        "Récepteur limité à 10 Mo et fichier de 25 Mo : seul « Refuser » est offert",
        "Receiver limited to 10 MB and a 25 MB file: only « Refuser » is offered",
    ),
    (
        "Écran de l'émetteur verrouillé : le récepteur dit « L'autre téléphone n'envoie rien » ou rien ne se "
        "passe ; déverrouillé, le transfert marche",
        "Sender's screen locked: the receiver says « L'autre téléphone n'envoie rien » or nothing happens; "
        "unlocked, the transfer works",
    ),
    (
        "Écran du récepteur éteint pendant un transfert, puis rallumé et déverrouillé : le récepteur dit "
        "« Rapprochez à nouveau les téléphones pour reprendre » et un contact reprend la réception partielle ; "
        "aucun message de balise inconnue sur l'émetteur (Android 15 et plus)",
        "Receiver's screen turned off during a transfer, then on and unlocked: the receiver says « Rapprochez à "
        "nouveau les téléphones pour reprendre » and a touch resumes the partial reception; no unknown-tag "
        "message on the sender (Android 15 and later)",
    ),
    (
        "Après ces essais, l'outil NFC (Options › Cartes NFC) lit encore une carte",
        "After these tries, the NFC tool (Options › Cartes NFC) still reads a card",
    ),
    (
        "Émetteur prêt à envoyer, touche Accueil : un contact donne « n'envoie rien » ; de retour dans l'app, "
        "il est de nouveau prêt",
        "Sender ready to send, Home pressed: a touch gets « n'envoie rien »; back in the app, it is ready again",
    ),
    (
        "Téléphones éloignés vers 50 %, « Annuler » sur le récepteur, puis contact : l'émetteur dit "
        "« L'autre téléphone a annulé »",
        "Phones parted at about 50 %, « Annuler » on the receiver, then a touch: the sender says "
        "« L'autre téléphone a annulé »",
    ),
    (
        "Un troisième téléphone touche l'émetteur pendant un transfert : il est dit occupé et l'émetteur offre "
        "« Recommencer avec ce téléphone »",
        "A third phone touches the sender during a transfer: it is told busy and the sender offers "
        "« Recommencer avec ce téléphone »",
    ),
    (
        "Récepteur vers 50 % qui touche un autre téléphone ERPLibre qui n'envoie rien : la réception partielle "
        "est gardée et le premier émetteur la reprend",
        "Receiver at about 50 % touching another ERPLibre phone that sends nothing: the partial reception is "
        "kept and the first sender resumes it",
    ),
    (
        "Le hub de chaque téléphone ne montre pas la note « Un autre service NFC peut répondre » ; sinon, "
        "noter quelle application répond à l'AID",
        "The hub of each phone does not show the note « Un autre service NFC peut répondre »; otherwise, "
        "note which app answers the AID",
    ),
    (
        "Une reprise se termine même quand son contact passe en petites trames après un premier contact "
        "en grandes trames",
        "A resume completes even when its contact uses short frames after a first contact with large frames",
    ),
    (
        "Android 10 ou plus, une musique de 20 Mo : le récepteur propose le Wi-Fi Direct, la permission est "
        "demandée une fois (Android 13 et plus : « Appareils à proximité » ; 10 à 12 : localisation), le "
        "contact revient seul après le dialogue, le transfert passe et les téléphones peuvent s'éloigner",
        "Android 10 or later, a 20 MB song: the receiver suggests Wi-Fi Direct, the permission is asked once "
        "(Android 13 and later: « Appareils à proximité »; 10 to 12: location), the contact comes back by "
        "itself after the dialog, the transfer runs and the phones can part",
    ),
    (
        "Pendant ce transfert Wi-Fi Direct, téléphones gardés ou remis ensemble : il reste en Wi-Fi Direct",
        "During that Wi-Fi Direct transfer, phones kept or put together again: it stays on Wi-Fi Direct",
    ),
    (
        "Permission refusée sur le récepteur : le transfert passe par le NFC, et les deux écrans disent que le "
        "Wi-Fi Direct n'est pas autorisé et que c'est plus lent",
        "Permission refused on the receiver: the transfer goes over NFC, and both screens say Wi-Fi Direct is "
        "not allowed and that it is slower",
    ),
    (
        "Wi-Fi coupé sur l'émetteur : le transfert passe par le NFC dès le départ ; les deux écrans disent que "
        "l'émetteur ne propose pas le Wi-Fi Direct pour cet envoi",
        "Wi-Fi off on the sender: the transfer goes over NFC from the start; both screens say the sender does "
        "not offer Wi-Fi Direct for this sending",
    ),
    (
        "Wi-Fi coupé sur le récepteur, fichier de 5 Mo : NFC sans question ni attente, et les deux écrans disent "
        "que le Wi-Fi de ce téléphone (récepteur) ou de l'autre téléphone (émetteur) est coupé",
        "Wi-Fi off on the receiver, a 5 MB file: NFC with no question and no wait, and both screens say the "
        "Wi-Fi of this phone (receiver) or of the other phone (sender) is off",
    ),
    (
        "Wi-Fi coupé en cours de transfert : « rapprochez les téléphones… », un contact continue en NFC et "
        "le fichier s'ouvre",
        "Wi-Fi turned off mid-transfer: « rapprochez les téléphones… », a touch continues over NFC and the file opens",
    ),
    (
        "Un téléphone Android 9 : Réception NFC demande le stockage avant tout contact, puis reçoit un fichier "
        "de 2 Mo par NFC",
        "An Android 9 phone: Réception NFC asks the storage permission before any touch, then receives a "
        "2 MB file over NFC",
    ),
    (
        "Récepteur Android 9, fichier de 5 Mo, émetteur prêt : le transfert passe par le NFC sans question ni "
        "attente ; le récepteur dit « Ce téléphone (Android 9 ou moins) ne peut pas utiliser le Wi-Fi Direct : "
        "le transfert continue en NFC, plus lentement. », l'émetteur la même raison pour l'autre téléphone",
        "Android 9 receiver, a 5 MB file, sender ready: the transfer goes over NFC with no question and no wait; "
        "the receiver says « Ce téléphone (Android 9 ou moins) ne peut pas utiliser le Wi-Fi Direct : le "
        "transfert continue en NFC, plus lentement. », the sender the same reason for the other phone",
    ),
    (
        "Android 10 à 12, localisation coupée sur le récepteur : NFC, et les deux écrans nomment la "
        "localisation ; Android 12, réponse « approximative » : NFC, et les deux écrans disent que le Wi-Fi "
        "Direct n'est pas autorisé",
        "Android 10 to 12, location off on the receiver: NFC, and both screens name the location; Android 12, "
        "answer « approximative »: NFC, and both screens say Wi-Fi Direct is not allowed",
    ),
    (
        "Facultatif : depuis un autre appareil du Wi-Fi habituel de l'émetteur, rien n'atteint le port du transfert",
        "Optional: from another device on the sender's usual Wi-Fi, nothing reaches the transfer port",
    ),
    (
        "Après une photo reçue, « Ouvrir » la montre dans la visionneuse du téléphone ; après une musique reçue, "
        "« Ouvrir » la joue dans le lecteur d'ERPLibre, source « Reçus »",
        "After a photo received, « Ouvrir » shows it in the phone's viewer; after a song received, « Ouvrir » "
        "plays it in ERPLibre's player, source « Reçus »",
    ),
    (
        "L'accueil du transfert de chaque téléphone liste l'historique, reçus et envoyés : nom, taille, date, "
        "lien (NFC ou Wi-Fi Direct) et fin (terminé, refusé, annulé, échec) ; il reste après l'arrêt de l'appli",
        "The transfer hub of each phone lists the history, received and sent: name, size, date, link (NFC or "
        "Wi-Fi Direct) and end (done, refused, cancelled, failed); it stays after the app is stopped",
    ),
    (
        "Écran de réception quitté pendant un transfert en Wi-Fi Direct : une fois le fichier arrivé, l'accueil "
        "en montre la ligne « Terminé » avec « Ouvrir » ; écran d'envoi quitté pendant une session : sa ligne "
        "« Annulé »",
        "Receive screen left during a Wi-Fi Direct transfer: once the file is in, the hub shows its « Terminé » "
        "row with « Ouvrir »; send screen left during a session: its « Annulé » row",
    ),
    (
        "Récepteur Android 9 : après une photo reçue, « Ouvrir » la montre, et sa ligne d'historique propose "
        "« Ouvrir » et « Ajouter à la galerie ERPLibre »",
        "Android 9 receiver: after a photo received, « Ouvrir » shows it, and its history row offers « Ouvrir » "
        "and « Ajouter à la galerie ERPLibre »",
    ),
    (
        "Historique, photo reçue, « Ajouter à la galerie ERPLibre » : Applications › Galerie la montre, dans "
        "une note « Reçu par NFC — <nom> » ; la ligne dit « Dans la galerie » et ouvre la note ; la photo est "
        "encore dans la galerie du téléphone",
        "History, photo received, « Ajouter à la galerie ERPLibre »: Applications › Galerie shows it, in a note "
        "« Reçu par NFC — <nom> »; the row says « Dans la galerie » and opens the note; the photo is still in "
        "the phone's gallery",
    ),
    (
        "Une photo reçue puis supprimée du téléphone : sa ligne dit « Fichier supprimé du téléphone. » sans "
        "« Ouvrir » ; « Supprimer » retire une ligne, « Tout effacer » toutes après confirmation, et aucun "
        "fichier n'est supprimé",
        "A photo received then deleted from the phone: its row says « Fichier supprimé du téléphone. » with no "
        "« Ouvrir »; « Supprimer » removes one row, « Tout effacer » every row once confirmed, and no file is "
        "deleted",
    ),
    (
        "Un APK -PnoNfcTransfer : Options › Transfert NFC dit « Retiré de cette version », le menu de partage "
        "n'offre pas « ERPLibre — envoyer par NFC », les réglages NFC du système ne listent aucun service "
        "ERPLibre",
        "A -PnoNfcTransfer APK: Options › Transfert NFC says « Retiré de cette version », the share menu has "
        "no « ERPLibre — envoyer par NFC », the system NFC settings list no ERPLibre service",
    ),
)


# ── Readers (pure) ───────────────────────────────────────────────────────


def _plain(text: str) -> str:
    """text with its no-break spaces (U+00A0, U+202F) read as plain spaces."""
    return text.replace("\u00a0", " ").replace("\u202f", " ")


def hub_note(nodes: list[Node]) -> str | None:
    """The hub's note shown in place of its buttons (HUB_NOTES), or None."""
    for n in nodes:
        if n.text in HUB_NOTES:
            return n.text
    return None


def hub_ready(nodes: list[Node]) -> bool:
    """Whether the hub shows both its buttons, « Recevoir » and « Envoyer un fichier »."""
    return bool(find_all(nodes, resource_id=RECEIVE_ID)) and bool(find_all(nodes, resource_id=SEND_ID))


def require_ready(nodes: list[Node]) -> None:
    """ScenarioSkipped naming the hub's note when one shows in nodes."""
    note = hub_note(nodes)
    if note is not None:
        raise ScenarioSkipped(tr(f"transfert NFC indisponible : « {note} »", f"NFC transfer unavailable: « {note} »"))


def shown_size(nodes: list[Node], resource_id: str) -> str | None:
    """The size a <select> of id resource_id shows (« 1 Mo »), from its text, else its content-desc; None if unread."""
    found = find_all(nodes, resource_id=resource_id)
    if not found:
        return None
    for value in (found[0].text, found[0].content_desc):
        m = SIZE_RE.search(_plain(value))
        if m:
            return m.group(0)
    return None


def outside_app(nodes: list[Node]) -> str | None:
    """The package in front of the app that may be a file picker, or None.

    None when a node of the app shows, when nothing does, or when only
    SYSTEM_PACKAGES do: a permission request or a notification is never
    taken for the picker.
    """
    packages = [n.package for n in nodes if n.package]
    if PACKAGE in packages:
        return None
    others = [p for p in packages if p not in SYSTEM_PACKAGES]
    return others[0] if others else None


def shown_texts(nodes: list[Node], limit: int = 4) -> str:
    """The first limit non-empty texts of the app's nodes, each in « », for a message; « — » when none."""
    texts = [n.text for n in nodes if n.package == PACKAGE and n.text.strip()][:limit]
    return " ".join(f"« {t} »" for t in texts) or "—"


# ── Phone ────────────────────────────────────────────────────────────────


def open_hub(d) -> list[Node]:
    """From anywhere: Options searched for SEARCH, the row « Transfert NFC » touched.

    Returns the hub's dump once it shows its buttons or a note, HUB_WAIT
    seconds at most after the hub shows (UiTimeout).
    """
    options.open_page(d, app.reset_to_home(d))
    nodes = options.search(d, SEARCH)
    if not find_all(nodes, resource_id=ROW_ID):
        raise UiError(
            tr(
                f"la recherche « {SEARCH} » ne montre pas la ligne « {OPTIONS_ROW} »",
                f"the search « {SEARCH} » does not show the row « {OPTIONS_ROW} »",
            )
        )
    options.open_row(d, OPTIONS_ROW)
    nodes = d.wait_dump(timeout=SCREEN_WAIT, resource_id=HUB_ID)
    deadline = time.monotonic() + HUB_WAIT
    while not hub_ready(nodes) and hub_note(nodes) is None:
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(
                    f"le hub ne montre ni « {RECEIVE} » ni sa note après {HUB_WAIT:.0f}s",
                    f"the hub shows neither « {RECEIVE} » nor its note after {HUB_WAIT:.0f}s",
                )
            )
        time.sleep(0.3)
        nodes = d.dump()
    return nodes


def open_settings(d) -> list[Node]:
    """The hub's ⚙ touched; returns the settings screen's dump once both size selects are in it."""
    app.tap_in_view(d, nodes=open_hub(d), resource_id=SETTINGS_ID)
    nodes = d.wait_dump(timeout=SCREEN_WAIT, resource_id=THRESHOLD_ID)
    if not find_all(nodes, resource_id=MAX_ID):
        d.scroll_to(resource_id=MAX_ID)
        nodes = d.dump()
    return nodes


def check_hub(ctx) -> None:
    """The row opens the hub, which shows « Recevoir » and « Envoyer un fichier »."""
    nodes = open_hub(ctx.device)
    require_ready(nodes)
    for rid, label in ((RECEIVE_ID, RECEIVE), (SEND_ID, SEND)):
        if not find_all(nodes, resource_id=rid, text=label):
            raise UiError(tr(f"bouton « {label} » absent du hub", f"button « {label} » missing from the hub"))
    if find_all(nodes, text=NO_HCE):
        ctx.log(tr(f"note du hub : « {NO_HCE} »", f"hub note: « {NO_HCE} »"))


def check_receive(ctx) -> None:
    """« Recevoir » shows the receive screen waiting for a sender; back leaves it.

    APPROACH counts once it is still shown RECEIVE_SETTLE seconds after
    it first appears. A permission request seen in that time is dismissed
    by back and skips the check; APPROACH replaced by another view (the
    failure of startReceive) is a UiError naming the texts shown.
    """
    d = ctx.device
    nodes = open_hub(d)
    require_ready(nodes)
    app.tap_in_view(d, nodes=nodes, resource_id=RECEIVE_ID)
    deadline = time.monotonic() + SCREEN_WAIT
    settled_at: float | None = None
    while True:
        nodes = d.dump()
        if android.is_permission_request(nodes):
            d.back()
            raise ScenarioSkipped(
                tr(
                    "Android demande le stockage (Android 7 à 9) : refusé par retour, le test n'accorde rien",
                    "Android asks the storage permission (Android 7 to 9): dismissed by back, the test grants nothing",
                )
            )
        now = time.monotonic()
        if find_all(nodes, text=APPROACH):
            if settled_at is None:
                settled_at = now + RECEIVE_SETTLE
            elif now >= settled_at:
                break
        elif settled_at is not None:
            shown = d.redact(shown_texts(nodes))
            raise UiError(
                tr(
                    f"« {APPROACH} » remplacé par : {shown}",
                    f"« {APPROACH} » replaced by: {shown}",
                )
            )
        elif now > deadline:
            raise UiTimeout(
                tr(
                    f"« {APPROACH} » absent après {SCREEN_WAIT:.0f}s",
                    f"« {APPROACH} » missing after {SCREEN_WAIT:.0f}s",
                )
            )
        time.sleep(0.3)
    ctx.log(tr("écran de réception en attente", "receive screen waiting"))
    d.back()
    d.wait_gone(timeout=SCREEN_WAIT, resource_id=RECEIVE_SCREEN_ID)


def check_settings(ctx) -> None:
    """The ⚙ shows the threshold and the largest file at their defaults; nothing is changed."""
    nodes = open_settings(ctx.device)
    read = {}
    for rid, default, what in (
        (THRESHOLD_ID, THRESHOLD_DEFAULT, ("seuil du Wi-Fi Direct", "Wi-Fi Direct threshold")),
        (MAX_ID, MAX_DEFAULT, ("plus gros fichier accepté", "largest file accepted")),
    ):
        value = shown_size(nodes, rid)
        if value is None:
            raise ScenarioSkipped(tr(f"{what[0]} illisible dans ce dump", f"{what[1]} unreadable in this dump"))
        if value != default:
            raise ScenarioSkipped(
                tr(
                    f"{what[0]} réglé à « {value} » sur ce téléphone, « {default} » par défaut",
                    f"{what[1]} set to « {value} » on this phone, « {default} » by default",
                )
            )
        read[rid] = value
    ctx.log(
        tr(
            f"réglages par défaut : {read[THRESHOLD_ID]}, {read[MAX_ID]}",
            f"default settings: {read[THRESHOLD_ID]}, {read[MAX_ID]}",
        )
    )


def check_send(ctx) -> None:
    """« Envoyer un fichier » offers the picker, which opens and is dismissed by back."""
    d = ctx.device
    nodes = open_hub(d)
    require_ready(nodes)
    send = find_all(nodes, resource_id=SEND_ID)
    if send and not send[0].enabled:
        raise ScenarioSkipped(tr(f"envoi impossible : « {NO_HCE} »", f"sending impossible: « {NO_HCE} »"))
    app.tap_in_view(d, nodes=nodes, resource_id=SEND_ID)
    d.wait_for(timeout=SCREEN_WAIT, resource_id=PICK_ID, text=PICK)
    app.tap_in_view(d, resource_id=PICK_ID)
    deadline = time.monotonic() + PICKER_WAIT
    while True:
        nodes = d.dump()
        picker = outside_app(nodes)
        if picker is not None:
            break
        if find_all(nodes, text=NO_PICKER):
            raise ScenarioSkipped(tr(f"« {NO_PICKER} »", f"« {NO_PICKER} »"))
        if time.monotonic() > deadline:
            raise UiTimeout(
                tr(
                    f"aucun sélecteur de fichiers après {PICKER_WAIT:.0f}s",
                    f"no file picker after {PICKER_WAIT:.0f}s",
                )
            )
        time.sleep(0.5)
    if picker in DOCUMENTS_UI:
        ctx.log(tr(f"sélecteur ouvert : {picker}", f"picker open: {picker}"))
    else:
        ctx.log(
            tr(
                f"sélecteur ouvert : {picker}, qui n'est pas DocumentsUI",
                f"picker open: {picker}, which is not DocumentsUI",
            )
        )
    close_picker(d)


def close_picker(d) -> None:
    """Presses back until the send screen shows PICK_ID again, PICKER_BACKS presses at most.

    DocumentsUI reopens in the folder this app used last, with its folder
    stack restored, and back moves up one folder while that stack holds
    more than one: a single press may leave the picker in front. Each
    press is followed by PICKER_BACK_WAIT seconds of dumps for the app,
    and nothing inside the picker is touched. UiError when the app comes
    back without PICK_ID, or when a window other than the app is still in
    front after the last press (named by its package).
    """
    front: str | None = None
    for _ in range(PICKER_BACKS):
        d.back()
        deadline = time.monotonic() + PICKER_BACK_WAIT
        while True:
            nodes = d.dump()
            front = outside_app(nodes)
            in_app = any(n.package == PACKAGE for n in nodes)
            if in_app and find_all(nodes, resource_id=PICK_ID):
                return
            if time.monotonic() >= deadline:
                break
            time.sleep(0.3)
        if in_app:
            if find_all(nodes, resource_id=SEND_SCREEN_ID):
                raise UiError(
                    tr(
                        f"l'écran d'envoi revient sans « {PICK} »",
                        f"the send screen comes back without « {PICK} »",
                    )
                )
            raise UiError(tr("le retour a quitté l'écran d'envoi", "back has left the send screen"))
    raise UiError(
        tr(
            f"{front or 'une autre fenêtre'} toujours devant l'app après {PICKER_BACKS} retours",
            f"{front or 'another window'} still in front of the app after {PICKER_BACKS} backs",
        )
    )


def run(ctx) -> None:
    steps = (
        lambda: check_hub(ctx),
        lambda: check_receive(ctx),
        lambda: check_settings(ctx),
        lambda: check_send(ctx),
    )
    for name, step in zip(CHECKS, steps, strict=True):
        ctx.check(name, step)
    for item in MANUAL:
        ctx.manual(tr(*item))
