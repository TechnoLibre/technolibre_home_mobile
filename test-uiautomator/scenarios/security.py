"""Options › Sécurité and its good-practices guide, read-only.

Each check starts from the home screen, the Options page opened:

- ``page``: the row « Sécurité » opens the security page, whose summary
  card « Par où commencer » and tool « Bonnes pratiques » show;
- ``bonnes_pratiques``: the card's « Lire les bonnes pratiques › » opens
  the guide on its title and its first topic « Votre compte ERPLibre »,
  and its « Sur cette page » lists the last, « Téléphone perdu ou volé »;
- ``taille_texte``: the guide's « Agrandir le texte » turns into
  « Diminuer le texte » once tapped, and back on the second tap; the size
  is not stored;
- ``bilan``: the page's « Voir le bilan › » opens the device check, which
  shows its score line, its first finding « Verrouillage de l'écran » and
  a status word (OK, À corriger or Inconnu);
- ``reseau``: the tool « Réseau Wi-Fi courant » opens the network check,
  which shows its score line, its first finding « Wi-Fi courant » and a
  status word;
- ``serveurs``: the tool « Serveurs Odoo et TLS » opens the server check,
  which shows a « Vérifier › » button per server, or says that no server
  is set up;
- ``appli``: the tool « Sécurité de l'appli ERPLibre » opens the app
  check, which shows its score line, its first finding « Base de données
  locale » and a status word;
- ``telephone_perdu``: the tool « Téléphone perdu ou volé » opens its
  guide on its first phase « Avant : préparer le téléphone » and its first
  step « Un code de verrouillage », and its « Sur cette page » lists the
  last phase, « Après »;
- ``ports_telephone``: the tool « Ports du téléphone » opens the phone
  port scan; « Balayer les ports » scans the phone's own TCP ports until
  the page says « Balayage terminé », then shows the line that ERPLibre
  opens no port and a status word. The scan contacts nothing outside the
  phone: the loopback and the phone's own Wi-Fi address. On Android 13
  and later the first scan asks for the notification permission; the
  check dismisses the request with back, which refuses nothing, and the
  scan runs without its notification;
- ``reseau_local``: the tool « Réseau local » opens the local network
  scan, which shows its two modes « Appareils et services à risque » and
  « Appareils et tous les ports ». Neither is touched: nothing contacts
  the network;
- ``option_applis``: the Options row « Permissions » opens on the switch
  « Voir toutes les applis installées ». The box is never touched: the
  check writes nothing.
- ``audit_applis``: the tool « Audit des applis » opens the app audit,
  which shows its first section « Accès puissants » and its score line.
  No « Corriger › » is touched: each would leave the app for the
  settings.
- ``journal_securite``: the tool « Journal de sécurité » opens the
  security log, which shows its line on the 90 days kept. Neither
  « Exporter » nor « Vider le journal » is touched: the first opens
  Android's share sheet, the second erases the log.
- ``mot_de_passe_divulgue``: the tool « Mot de passe divulgué » opens the
  leaked password check, which shows its section « Vérifier un mot de
  passe ». Neither « Vérifier les mots de passe enregistrés » nor
  « Vérifier » is touched: each contacts a third party, Have I Been Pwned.

The buttons that open a screen (Options rows, Android's developer
options, a finding's « Corriger » or « Vérifier », the lost phone guide's
« Ouvrir … ») are never touched, as the settings or the browser would leave
the app; nor is « Autoriser la localisation »,
which would grant a permission, nor a server's « Vérifier », which would
contact the server. They, and the reading of the pages by
TalkBack, are MANUAL lines, as are the security alerts, which need a
setting of Android changed, and the refused biometric unlock, which needs
a finger. Writes nothing but what the app itself logs:
the security log keeps the phone scan and the audit the checks read, and
the app keeps the phone's settings it compares at the next check; no
note, no setting, nothing sent to a server.
"""

from __future__ import annotations

import re
import time

from uia import android, app, options
from uia.errors import UiError
from uia.lang import tr
from uia.nodes import Node, find_all

NAME = "security"
TITLE = ("Sécurité : la page et le guide des bonnes pratiques", "Security: the page and the good-practices guide")

ROW_TITLE = "Sécurité"  # security.title: the Options row's content-desc and the page's title
SUMMARY_TITLE = "Par où commencer"  # security.summary.title
#: The summary card's button (security.summary.read); the « › » after the label is aria-hidden.
READ_RE = re.compile(r"^\s*Lire les bonnes pratiques\s*›?\s*$")
#: The tool's button: its title, alone or followed by its line (security.practices.title, security.tools.practices).
TOOL_RE = re.compile(r"^\s*Bonnes pratiques(\s|$)")
GUIDE_TITLE = "Bonnes pratiques"  # security.practices.title
FIRST_TOPIC = "Votre compte ERPLibre"  # security.practices.account.title
LAST_TOPIC = "Téléphone perdu ou volé"  # security.practices.lost.title
#: The text size button (guide.larger, guide.smaller): its label names what a tap does next.
LARGER_RE = re.compile(r"^\s*Agrandir le texte\s*$")
SMALLER_RE = re.compile(r"^\s*Diminuer le texte\s*$")
#: The « Sur cette page » chip of the last topic.
LAST_TOC_RE = re.compile(rf"^\s*{re.escape(LAST_TOPIC)}\s*$")
#: The device check card's button (security.device.open).
DEVICE_OPEN_RE = re.compile(r"^\s*Voir le bilan\s*›?\s*$")
DEVICE_TITLE = "Bilan de l'appareil"  # security.device.title
FIRST_FINDING = "Verrouillage de l'écran"  # security.device.screen_lock.title
#: The score line of both checks (security.score).
SCORE_RE = re.compile(r"^\s*OK : \d+ · À corriger : \d+ · Inconnu : \d+\s*$")
#: The network check's tool: its title, alone or followed by its line (security.network.title, security.tools.network).
NETWORK_TOOL_RE = re.compile(r"^\s*Réseau Wi-Fi courant(\s|$)")
FIRST_NETWORK_FINDING = "Wi-Fi courant"  # security.network.wifi.title
#: The server check's tool: its title, alone or followed by its line (security.servers.title, security.tools.servers).
SERVERS_TOOL_RE = re.compile(r"^\s*Serveurs Odoo et TLS(\s|$)")
#: A server's « Vérifier › » (security.servers.check), alone or with the host a screen reader hears after it.
SERVER_CHECK_RE = re.compile(r"^\s*Vérifier(\s*:\s*\S+)?\s*›?\s*$")
NO_SERVER = "Aucun serveur Odoo n'est configuré dans l'appli."  # security.servers.none
#: What shows once the server check is read: a server's button, or the line that says there is none.
SERVERS_READY = {"check": {"regex": SERVER_CHECK_RE}, "none": {"text": NO_SERVER}}
#: The app check's tool: its title, alone or followed by its line (security.app.title, security.tools.app).
APP_TOOL_RE = re.compile(r"^\s*Sécurité de l'appli ERPLibre(\s|$)")
FIRST_APP_FINDING = "Base de données locale"  # security.app.database.title
#: The lost phone guide's tool: its title, alone or followed by its line (security.lost.title, security.tools.lost).
LOST_TOOL_RE = re.compile(r"^\s*Téléphone perdu ou volé(\s|$)")
LOST_FIRST_PHASE = "Avant : préparer le téléphone"  # security.lost.before.title
LOST_FIRST_STEP = "Un code de verrouillage"  # security.lost.lock.title
LOST_LAST_PHASE = "Après"  # security.lost.after.title
#: The « Sur cette page » chip of the last phase.
LOST_LAST_TOC_RE = re.compile(rf"^\s*{re.escape(LOST_LAST_PHASE)}\s*$")
#: The phone ports' tool: its title, alone or followed by its line (security.ports.title, security.tools.ports).
PORTS_TOOL_RE = re.compile(r"^\s*Ports du téléphone(\s|$)")
#: The scan's start button (security.ports.start, or security.ports.again once a scan ran in this
#: process); the « › » after the label is aria-hidden.
PORTS_START_RE = re.compile(r"^\s*Balayer (les ports|de nouveau)\s*›?\s*$")
#: The status line of a finished scan (security.ports.status.done).
PORTS_DONE_RE = re.compile(r"^\s*Balayage terminé\b")
PORTS_APP_NONE = (  # security.ports.app_none
    "ERPLibre n'ouvre lui-même aucun port d'écoute, sauf pendant qu'il envoie un fichier par Wi-Fi Direct, "
    "sur ce seul lien."
)
#: Seconds a full phone scan may take: 65535 ports, each on the loopback and the Wi-Fi address.
PORT_SCAN_WAIT = 180
#: The local network's tool: its title, alone or followed by its line (security.lan.title, security.tools.lan).
LAN_TOOL_RE = re.compile(r"^\s*Réseau local(\s|$)")
#: The two mode buttons (security.lan.mode.risky, security.lan.mode.all); the « › » after each is aria-hidden.
LAN_RISKY_RE = re.compile(r"^\s*Appareils et services à risque(\s|$)")
LAN_ALL_RE = re.compile(r"^\s*Appareils et tous les ports(\s|$)")
#: A status pill: its aria-hidden glyph may or may not reach the dump (security.status.*).
STATUS_RE = re.compile(r"^\s*[✓⚠?•]?\s*(OK|À corriger|Inconnu|À examiner)\s*$")
WAIT = 15

#: The app audit's tool: its title, alone or followed by its line (security.audit.title, security.tools.audit).
AUDIT_TOOL_RE = re.compile(r"^\s*Audit des applis(\s|$)")
AUDIT_FIRST_SECTION = "Accès puissants"  # security.audit.access.title

#: The security log's tool: its title, alone or followed by its line (security.log.title, security.tools.log).
LOG_TOOL_RE = re.compile(r"^\s*Journal de sécurité(\s|$)")
LOG_RETENTION = (  # security.log.retention
    "Les entrées de plus de 90 jours sont effacées automatiquement ; exportez-les avant si vous voulez les garder."
)

#: The leaked password check's tool: its title, alone or followed by its line (security.hibp.title, security.tools.hibp).
HIBP_TOOL_RE = re.compile(r"^\s*Mot de passe divulgué(\s|$)")
HIBP_TYPED_TITLE = "Vérifier un mot de passe"  # security.hibp.typed.title

PERMISSIONS_ROW = "Permissions"  # button.permissions: the fold's title on the Options page
ALL_APPS_LABEL = "Voir toutes les applis installées"  # permissions.all_packages.label

MANUAL = (
    (
        "dans Bonnes pratiques, chaque bouton « Ouvrir … › » mène à la ligne ou à la page qu'il nomme",
        "in Good practices, each « Open … › » button leads to the row or page it names",
    ),
    (
        "sur le téléphone, « Ouvrir les options pour les développeurs » les ouvre, ou dit sous le bouton qu'Android ne l'a pas fait",
        "on the phone, « Open developer options » opens them, or says under the button that Android did not",
    ),
    (
        "TalkBack lit chaque outil de la page Sécurité par son titre puis sa ligne, et chaque avertissement par « Attention : »",
        "TalkBack reads each tool of the Security page by its title then its line, and each warning by « Attention : »",
    ),
    (
        "dans Bilan de l'appareil, chaque « Corriger › » ouvre l'écran de réglages qui change la ligne, et le bilan suit au retour dans l'appli",
        "in Device check, each « Fix › » opens the settings screen that changes the line, and the check follows on return to the app",
    ),
    (
        "TalkBack lit chaque état par son mot (OK, À corriger, Inconnu) et chaque « Corriger » avec le titre de sa ligne",
        "TalkBack reads each status by its word (OK, To fix, Unknown) and each « Fix » with its line's title",
    ),
    (
        "dans Réseau Wi-Fi courant, sur un Wi-Fi ouvert, la ligne « Wi-Fi courant » dit « À corriger » et « Corriger › » ouvre les réglages du Wi-Fi",
        "in Current Wi-Fi network, on an open Wi-Fi, the « Current Wi-Fi » line says « To fix » and « Fix › » opens the Wi-Fi settings",
    ),
    (
        "dans Serveurs Odoo et TLS, « Vérifier » d'un serveur en https montre ses constats, puis les appareils appairés de chaque compte appairé ; « Ouvrir dans Odoo pour révoquer » ouvre la fiche de l'appareil dans le navigateur",
        "in Odoo servers and TLS, « Check » on an https server shows its findings, then the paired devices of each paired account; « Open in Odoo to revoke » opens the device's form in the browser",
    ),
    (
        "dans Sécurité de l'appli ERPLibre, biométrie désactivée, « Ouvrir Biométrie › » mène à la ligne Biométrie des Options",
        "in ERPLibre app security, with biometry off, « Open Biometry › » leads to the Biometry row of Options",
    ),
    (
        "dans Téléphone perdu ou volé, « Ouvrir Find Hub (android.com/find) » ouvre la page dans le navigateur, et « Ouvrir À propos du téléphone » l'écran qui montre l'IMEI",
        "in Lost or stolen phone, « Open Find Hub (android.com/find) » opens the page in the browser, and « Open About phone » the screen that shows the IMEI",
    ),
    (
        "TalkBack lit chaque étape de Téléphone perdu ou volé par son titre, et le bouton Find Hub en disant qu'il ouvre le navigateur",
        "TalkBack reads each step of Lost or stolen phone by its title, and the Find Hub button saying it opens the browser",
    ),
    (
        "sur Android 11 ou moins, « Autoriser la localisation » de la ligne « Wi-Fi courant » demande la permission, puis la ligne donne le type de sécurité",
        "on Android 11 or older, « Allow location » on the « Current Wi-Fi » line asks for the permission, then the line gives the security type",
    ),
    (
        "dans Ports du téléphone, « Arrêter » stoppe le balayage et la page dit « Balayage arrêté »",
        "in Phone ports, « Stop » stops the scan and the page says « Scan stopped »",
    ),
    (
        "avec le débogage adb sans fil ou adb tcpip actif, le port 5555 sort « À corriger »",
        "with wireless adb or adb tcpip on, port 5555 shows « To fix »",
    ),
    (
        "« Appareils et services à risque » demande confirmation en nommant le sous-réseau, la passerelle et le nombre d'adresses ; « Annuler » ne balaie rien",
        "« Devices and risky services » asks for a confirmation naming the subnet, the gateway and the address count; « Cancel » scans nothing",
    ),
    (
        "en mode tous les ports, l'estimation s'affiche avant ; la notification « Balayage en cours · Arrêter » montre la progression et « Arrêter » l'arrête",
        "in every-port mode, the estimate shows first; the notification « Balayage en cours · Arrêter » shows the progress and « Arrêter » stops it",
    ),
    (
        "quitter l'appli pendant un balayage le laisse continuer ; rouvrir la page montre le résultat",
        "leaving the app during a scan lets it go on; reopening the page shows the result",
    ),
    (
        "couper le Wi-Fi pendant un balayage le marque « interrompu », jamais « rien d'exposé »",
        "turning Wi-Fi off during a scan marks it « interrupted », never « nothing exposed »",
    ),
    (
        "sur Android 13+, le premier balayage demande l'autorisation des notifications ; la refuser n'empêche pas le balayage, et « Arrêter » de la page l'arrête",
        "on Android 13+, the first scan asks for the notification permission; refusing it does not prevent the scan, and the page's « Stop » stops it",
    ),
    (
        "toucher la notification « Balayage en cours » ramène à l'appli",
        "touching the « Balayage en cours » notification brings back the app",
    ),
    (
        "forcer l'arrêt de l'appli pendant un balayage, puis rouvrir la page : le balayage se lit « interrompu », avec sa date",
        "force-stopping the app during a scan, then reopening the page: the scan reads « interrupted », with its date",
    ),
    (
        "avec un VPN actif, le balayage vise le Wi-Fi, ou s'arrête « bind_failed »",
        "with a VPN on, the scan targets the Wi-Fi, or stops « bind_failed »",
    ),
    (
        "dans Applications, « 🔍 Scan » demande confirmation en nommant le sous-réseau Wi-Fi ; sans Wi-Fi il le dit sans balayer",
        "in Applications, « 🔍 Scan » asks for confirmation naming the Wi-Fi subnet; without Wi-Fi it says so and scans nothing",
    ),
    (
        "décocher « Voir toutes les applis installées » : Bilan de l'appareil et Ressources › Classements disent « Liste partielle : l'option … est coupée » ; la recocher les rend complètes",
        "unchecking « See every installed app »: Device check and Resources › Rankings say « Partial list: the option … is off »; checking it again makes them complete",
    ),
    (
        "dans un APK -PnoQueryAllPackages, la case « Voir toutes les applis installées » est grisée et dit « Retiré de cette version »",
        "in a -PnoQueryAllPackages APK, the « See every installed app » box is disabled and says « Removed from this build »",
    ),
    (
        "dans Audit des applis, « Corriger › » d'une appli ouvre sa page dans les réglages d'Android",
        "in App audit, an app's « Fix › » opens its page in the Android settings",
    ),
    (
        "une appli installée hors magasin avec un service d'accessibilité actif sort « À corriger »",
        "an app installed from outside a store with an active accessibility service shows « To fix »",
    ),
    (
        "sans l'accès aux données d'usage, « Applis rarement utilisées » est « Inconnu » et son bouton ouvre l'écran de cet accès",
        "without usage access, « Rarely used apps » is « Unknown » and its button opens that access's screen",
    ),
    (
        "dans Audit des applis, « Applis système (n) » s'ouvre au toucher et liste les applis système qui ont une permission sensible",
        "in App audit, « Applis système (n) » opens when touched and lists the system apps holding a sensitive permission",
    ),
    (
        "après un balayage des ports, le Journal de sécurité le liste avec son nombre « à corriger » ; un second balayage dit ce qui est nouveau",
        "after a port scan, the Security log lists it with its « to fix » count; a second scan says what is new",
    ),
    (
        "« Exporter (JSON) » partage un fichier sans nom de compte ni adresse d'hôte",
        "« Export (JSON) » shares a file with no account name nor host address",
    ),
    (
        "« Vider le journal » demande confirmation",
        "« Clear the log » asks first",
    ),
    (
        "activer le débogage USB, revenir dans l'appli : une notification « Débogage USB activé » arrive et le Journal de sécurité la liste",
        "turn USB debugging on and come back: a « USB debugging turned on » notification arrives and the Security log lists it",
    ),
    (
        "toucher une alerte de sécurité ouvre le Journal de sécurité sur ce changement, déplié",
        "touching a security alert opens the Security log on that change, unfolded",
    ),
    (
        "`adb shell cmd jobscheduler run -f ca.erplibre.home 4826`, appli fermée, après un changement : la notification arrive ; à la réouverture, le journal l'a",
        "with the app closed, after a change, run the job by adb: the notification arrives; reopened, the log has it",
    ),
    (
        "au premier lancement après installation, aucune alerte",
        "on the first launch after install, no alert",
    ),
    (
        "notifications refusées : Options › Sécurité et le Journal de sécurité disent « Les alertes de sécurité ont besoin des notifications. » et le bouton ouvre les réglages de l'appli",
        "notifications refused: Options › Security and the Security log say security alerts need notifications, and the button opens the app's settings",
    ),
    (
        "annuler l'empreinte au démarrage, rouvrir et déverrouiller : le journal liste « Déverrouillage biométrique refusé »",
        "cancel the fingerprint at start, reopen and unlock: the log lists « Biometric unlock refused »",
    ),
    (
        "taper « password » dans « Vérifier un mot de passe » : « Divulgué … fois », le champ se vide, le journal le liste sans compte",
        "type « password »: « Leaked … times », the field empties, the log lists it without account",
    ),
    (
        "enregistrer un nouveau mot de passe d'application : l'appli propose de le vérifier ; « Non » ne contacte rien",
        "save a new app password: the app offers the check; « No » contacts nothing",
    ),
    (
        "décocher l'option dans Réglages : aucune proposition à l'enregistrement",
        "untick the option: no offer at save",
    ),
    (
        "un APK `-PnoHibp` dit « Retiré de cette version »",
        "a `-PnoHibp` APK says « Removed from this build »",
    ),
)


def page_ready(nodes: list[Node]) -> bool:
    """Whether the dump is the security page: its summary card's title and the tool."""
    return bool(find_all(nodes, text=SUMMARY_TITLE)) and bool(find_all(nodes, regex=TOOL_RE))


def open_security(d) -> list[Node]:
    """From anywhere: Options › « Sécurité »; returns the dump once the page shows its summary and tool."""
    options.open_page(d, app.reset_to_home(d))
    options.open_row(d, ROW_TITLE)
    return d.wait_dump(timeout=WAIT, text=SUMMARY_TITLE)


def open_guide(d) -> list[Node]:
    """Opens the guide from the summary card; returns the dump once its first topic shows."""
    open_security(d)
    app.tap_in_view(d, regex=READ_RE)
    return d.wait_dump(timeout=WAIT, text=FIRST_TOPIC)


def check_page(ctx) -> None:
    """Asserts the row opens the page with its summary card and its tool."""
    nodes = open_security(ctx.device)
    if not page_ready(nodes):
        raise UiError(tr("la page Sécurité n'affiche pas sa carte et son outil", "the Security page lacks its card and tool"))


def check_guide(ctx) -> None:
    """Asserts the guide opens on its title and first topic, and « Sur cette page » lists the last one."""
    d = ctx.device
    nodes = open_guide(d)
    if not find_all(nodes, text=GUIDE_TITLE):
        raise UiError(tr(f"titre « {GUIDE_TITLE} » absent", f"title « {GUIDE_TITLE} » missing"))
    if not find_all(nodes, regex=LAST_TOC_RE):
        raise UiError(tr(f"« {LAST_TOPIC} » absent de « Sur cette page »", f"« {LAST_TOPIC} » missing from « On this page »"))


def check_text_size(ctx) -> None:
    """Taps the guide's text size button twice; asserts its label after each tap."""
    d = ctx.device
    nodes = open_guide(d)
    app.tap_in_view(d, nodes=nodes, regex=LARGER_RE)
    d.wait_dump(timeout=WAIT, regex=SMALLER_RE)
    app.tap_in_view(d, regex=SMALLER_RE)
    d.wait_dump(timeout=WAIT, regex=LARGER_RE)


def device_ready(nodes: list[Node]) -> bool:
    """Whether the dump is the device check read: its score line, its first finding and a status word."""
    return (
        bool(find_all(nodes, regex=SCORE_RE))
        and bool(find_all(nodes, text=FIRST_FINDING))
        and bool(find_all(nodes, regex=STATUS_RE))
    )


def check_device(ctx) -> None:
    """Opens the device check from its card; asserts the score, the first finding and a status word."""
    d = ctx.device
    nodes = open_security(d)
    app.tap_in_view(d, nodes=nodes, regex=DEVICE_OPEN_RE)
    nodes = d.wait_dump(timeout=WAIT, text=FIRST_FINDING)
    if not device_ready(nodes):
        raise UiError(tr("le bilan de l'appareil n'affiche pas son bilan chiffré et ses états", "the device check lacks its score and statuses"))


def check_network(ctx) -> None:
    """Opens the network check from its tool; asserts the score, the first finding and a status word."""
    d = ctx.device
    nodes = open_security(d)
    app.tap_in_view(d, nodes=nodes, regex=NETWORK_TOOL_RE)
    nodes = d.wait_dump(timeout=WAIT, text=FIRST_NETWORK_FINDING)
    if not network_ready(nodes):
        raise UiError(tr("le bilan du réseau n'affiche pas son bilan chiffré et ses états", "the network check lacks its score and statuses"))


def network_ready(nodes: list[Node]) -> bool:
    """Whether the dump is the network check read: its score line, its first finding and a status word."""
    return (
        bool(find_all(nodes, regex=SCORE_RE))
        and bool(find_all(nodes, text=FIRST_NETWORK_FINDING))
        and bool(find_all(nodes, regex=STATUS_RE))
    )


def servers_ready(nodes: list[Node]) -> bool:
    """Whether the dump is the server check: a server's « Vérifier › », or the line that says there is none."""
    return any(find_all(nodes, **criteria) for criteria in SERVERS_READY.values())


def check_servers(ctx) -> None:
    """Opens the server check from its tool; waits for a server's « Vérifier › » or the no-server line, touching neither."""
    d = ctx.device
    nodes = open_security(d)
    app.tap_in_view(d, nodes=nodes, regex=SERVERS_TOOL_RE)
    d.wait_any(SERVERS_READY, timeout=WAIT)


def app_ready(nodes: list[Node]) -> bool:
    """Whether the dump is the app check read: its score line, its first finding and a status word."""
    return (
        bool(find_all(nodes, regex=SCORE_RE))
        and bool(find_all(nodes, text=FIRST_APP_FINDING))
        and bool(find_all(nodes, regex=STATUS_RE))
    )


def check_app(ctx) -> None:
    """Opens the app check from its tool; asserts the score, the first finding and a status word."""
    d = ctx.device
    nodes = open_security(d)
    app.tap_in_view(d, nodes=nodes, regex=APP_TOOL_RE)
    nodes = d.wait_dump(timeout=WAIT, text=FIRST_APP_FINDING)
    if not app_ready(nodes):
        raise UiError(tr("le bilan de l'appli n'affiche pas son bilan chiffré et ses états", "the app check lacks its score and statuses"))


def lost_ready(nodes: list[Node]) -> bool:
    """Whether the dump is the lost phone guide: its first phase and step, and the last phase in « Sur cette page »."""
    return (
        bool(find_all(nodes, text=LOST_FIRST_PHASE))
        and bool(find_all(nodes, text=LOST_FIRST_STEP))
        and bool(find_all(nodes, regex=LOST_LAST_TOC_RE))
    )


def check_lost(ctx) -> None:
    """Opens the lost phone guide from its tool; asserts its first phase and step and the TOC's last phase."""
    d = ctx.device
    nodes = open_security(d)
    app.tap_in_view(d, nodes=nodes, regex=LOST_TOOL_RE)
    nodes = d.wait_dump(timeout=WAIT, text=LOST_FIRST_PHASE)
    if not lost_ready(nodes):
        raise UiError(tr("le guide Téléphone perdu ou volé n'affiche pas ses parties", "the Lost or stolen phone guide lacks its phases"))


def ports_ready(nodes: list[Node]) -> bool:
    """Whether the dump is the finished phone scan: the line that ERPLibre opens no port, and a status word."""
    return bool(find_all(nodes, text=PORTS_APP_NONE)) and bool(find_all(nodes, regex=STATUS_RE))


def wait_past_notice(d, timeout: float, regex: re.Pattern[str]) -> list[Node]:
    """Dumps until a node matches regex and returns that dump; raises UiError after timeout seconds.

    The notification permission request the first scan asks for is
    dismissed with back, which Android does not count as a refusal: the
    page then starts the scan without its notification.
    """
    deadline = time.monotonic() + timeout
    while True:
        nodes = d.dump()
        if android.is_permission_request(nodes):
            d.back()
            continue
        if find_all(nodes, regex=regex):
            return nodes
        if time.monotonic() >= deadline:
            raise UiError(tr("le balayage n'a pas fini à temps", "the scan did not finish in time"))
        time.sleep(1)


def check_ports(ctx) -> None:
    """Opens Ports du téléphone, scans, waits for « Balayage terminé »; asserts the no-port line and a status word."""
    d = ctx.device
    nodes = open_security(d)
    app.tap_in_view(d, nodes=nodes, regex=PORTS_TOOL_RE)
    nodes = d.wait_dump(timeout=WAIT, regex=PORTS_START_RE)
    app.tap_in_view(d, nodes=nodes, regex=PORTS_START_RE)
    nodes = wait_past_notice(d, PORT_SCAN_WAIT, PORTS_DONE_RE)
    if not ports_ready(nodes):
        raise UiError(tr("Ports du téléphone n'affiche pas sa ligne et ses états", "Phone ports lacks its line and statuses"))


def lan_ready(nodes: list[Node]) -> bool:
    """Whether the dump is the local network page: both mode buttons."""
    return bool(find_all(nodes, regex=LAN_RISKY_RE)) and bool(find_all(nodes, regex=LAN_ALL_RE))


def check_lan(ctx) -> None:
    """Opens Réseau local; asserts both mode buttons show. Neither is touched: nothing contacts the network."""
    d = ctx.device
    nodes = open_security(d)
    app.tap_in_view(d, nodes=nodes, regex=LAN_TOOL_RE)
    nodes = d.wait_dump(timeout=WAIT, regex=LAN_RISKY_RE)
    if not lan_ready(nodes):
        raise UiError(tr("Réseau local n'affiche pas ses deux modes", "Local network lacks its two modes"))


def check_hibp(ctx) -> None:
    """Opens Mot de passe divulgué from its tool; waits for its section « Vérifier un mot de passe ».

    Neither button is touched: each check contacts a third party, Have I
    Been Pwned, with 5 characters of a password's hash.
    """
    d = ctx.device
    nodes = open_security(d)
    app.tap_in_view(d, nodes=nodes, regex=HIBP_TOOL_RE)
    d.wait_dump(timeout=WAIT, text=HIBP_TYPED_TITLE)


def check_log(ctx) -> None:
    """Opens Journal de sécurité from its tool; waits for its retention line.

    Neither « Exporter » nor « Vider le journal » is touched: the first
    opens Android's share sheet, the second erases the log.
    """
    d = ctx.device
    nodes = open_security(d)
    app.tap_in_view(d, nodes=nodes, regex=LOG_TOOL_RE)
    d.wait_dump(timeout=WAIT, text=LOG_RETENTION)


def audit_ready(nodes: list[Node]) -> bool:
    """Whether the dump is the app audit read: its first section and its score line."""
    return bool(find_all(nodes, text=AUDIT_FIRST_SECTION)) and bool(find_all(nodes, regex=SCORE_RE))


def check_audit(ctx) -> None:
    """Opens Audit des applis from its tool; asserts its first section and its score line, touching no button."""
    d = ctx.device
    nodes = open_security(d)
    app.tap_in_view(d, nodes=nodes, regex=AUDIT_TOOL_RE)
    nodes = d.wait_dump(timeout=WAIT, text=AUDIT_FIRST_SECTION)
    if not audit_ready(nodes):
        raise UiError(tr("Audit des applis n'affiche pas son premier volet et son bilan chiffré", "App audit lacks its first section and its score"))


def check_all_apps_option(ctx) -> None:
    """Opens the Options row « Permissions »; asserts its switch « Voir toutes les applis installées » shows.

    The box is never touched: the check writes nothing.
    """
    d = ctx.device
    options.open_page(d, app.reset_to_home(d))
    app.tap_in_view(d, text=PERMISSIONS_ROW)
    d.wait_dump(timeout=WAIT, text=ALL_APPS_LABEL)


def run(ctx) -> None:
    ctx.check("page", lambda: check_page(ctx))
    ctx.check("bonnes_pratiques", lambda: check_guide(ctx))
    ctx.check("taille_texte", lambda: check_text_size(ctx))
    ctx.check("bilan", lambda: check_device(ctx))
    ctx.check("reseau", lambda: check_network(ctx))
    ctx.check("serveurs", lambda: check_servers(ctx))
    ctx.check("appli", lambda: check_app(ctx))
    ctx.check("ports_telephone", lambda: check_ports(ctx))
    ctx.check("reseau_local", lambda: check_lan(ctx))
    ctx.check("option_applis", lambda: check_all_apps_option(ctx))
    ctx.check("audit_applis", lambda: check_audit(ctx))
    ctx.check("journal_securite", lambda: check_log(ctx))
    ctx.check("mot_de_passe_divulgue", lambda: check_hibp(ctx))
    ctx.check("telephone_perdu", lambda: check_lost(ctx))
    for item in MANUAL:
        ctx.manual(tr(*item))
