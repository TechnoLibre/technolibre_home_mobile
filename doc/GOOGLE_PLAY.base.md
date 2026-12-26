<!---------------------------->
<!-- multilingual suffix: en, fr -->
<!-- no suffix: en -->
<!---------------------------->

<!-- [en] -->
# Google Play — justifications and open gaps

The app is installed by APK. **No Play-ready build exists yet**: this page
writes down what a Play build must leave out and how each permission it keeps
is justified, so that nothing in the app closes the door to Google Play.

## What `-PnoChatRealtime` removes, and what it keeps

`-PnoChatRealtime` removes only `ChatPushService`, the permanent connection of
the chat notifications at levels 1 and 2 (its class and its manifest entry,
both in the `realtime` source set). The main manifest keeps, in every build:

- `SmsGatewayService`, a `specialUse` foreground service, with
  `SmsInboundReceiver`, `SmsBootReceiver` and `SmsWatchdogJob`;
- `SEND_SMS` and `RECEIVE_SMS`;
- the call permissions `READ_CALL_LOG`, `CALL_PHONE` and `READ_PHONE_STATE`;
- `SCHEDULE_EXACT_ALARM`;
- `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`.

## What a Play variant must remove (open gap)

A Play variant does not exist. It must remove, through a manifest of its own
source set with `tools:node="remove"`:

- the SMS gateway: its sources and its manifest entries (`SmsGatewayService`,
  `SmsInboundReceiver`, `SmsBootReceiver`, `SmsWatchdogJob`);
- `SEND_SMS`, `RECEIVE_SMS` and `READ_CALL_LOG`, which Play reserves for the
  default SMS or phone app; `CALL_PHONE` and `READ_PHONE_STATE` are to be
  reviewed with the phone keypad;
- `SCHEDULE_EXACT_ALARM`, used by the SMS gateway alone;
- `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` when the build has no realtime
  (`-PnoChatRealtime`);
- `QUERY_ALL_PACKAGES`: a Play build passes `-PnoQueryAllPackages`.

The Play build decided for now drops levels 1 and 2: it is a
`-PnoChatRealtime` build, so it needs neither the `specialUse` service of the
chat nor the battery exemption. Levels 3 to 5 run on JobScheduler.

`SecurityScanService` is not on this list: a Play build keeps it with the
justification below, or leaves it out with `-PnoScanService`.

## The security scan service (`specialUse`)

`SecurityScanService` runs the scans of Options › Security: the phone's own
TCP ports, and the devices of the phone's own Wi-Fi network. The user starts
each scan, confirms the network for a local network scan, follows its
progress in the notification « Balayage en cours » and stops it from its
« Arrêter » action; the scan goes on when the app leaves the screen, which a
scan of every port of every device needs. No other foreground-service type
covers a scan the user starts on the phone or on its own network: it is no
data sync, no media, no location, no connected device. The manifest's
`PROPERTY_SPECIAL_USE_FGS_SUBTYPE` states the same use. A Play build keeps
the service with this justification.

`-PnoScanService` removes it, for a build that must do without: the
manifest of `src/noscanservice` drops the service entry, and
`BuildConfig.SCAN_SERVICE` turns false. A scan then runs only while its page
is open; leaving the page stops it, and leaving the screen interrupts it
(« interrompu »), never reading « nothing exposed ». `FOREGROUND_SERVICE` and
`FOREGROUND_SERVICE_SPECIAL_USE` stay in that build, since the SMS gateway's
`specialUse` service and the other foreground services of the main manifest
need them; a Play variant drops `FOREGROUND_SERVICE_SPECIAL_USE` only once
no `specialUse` service is left.

Android 17 (API 37) adds the runtime permission `ACCESS_LOCAL_NETWORK`. It
is needed only once the app targets API 37; the app targets 36, so nothing
is asked today. It would then cover the local network scan, the SSH
discovery of Applications, an Odoo server on the local network, and Cast.

## What `-PnoQueryAllPackages` removes

The main manifest declares `QUERY_ALL_PACKAGES`, so that the unknown sources
line of the Device check, the App audit and the Resources rankings see every
installed app, not only those with a home screen icon. Play allows it only to apps whose core
purpose needs it. `-PnoQueryAllPackages` stacks the manifest of
`src/noallpackages`, which removes the permission (`tools:node="remove"`),
and sets `BuildConfig.QUERY_ALL_PACKAGES` to false. Every reader goes through
`PackageVisibility`, which then shows the launcher apps and the app itself
only; each list says it is partial. In Options › Permissions the switch « See
every installed app » is disabled and reads « Removed from this build ». In
any other build the same switch, on by default, stops the permission's use.

## What `-PnoHibp` removes

Options › Security › Leaked password makes one call to a third party, and
only one: Have I Been Pwned's Pwned Passwords range API
(`api.pwnedpasswords.com`). The app computes the SHA-1 of a password on the
phone and sends only its first 5 hexadecimal characters, over https, with
the header `Add-Padding: true` so that the size of the answer tells nothing;
the suffixes that come back are compared on the phone. It runs only after a
tap (stored passwords, a typed password) or a yes to the question asked when
a page saves a new password, never in the background. The option « Check
passwords with Have I Been Pwned », in Options › Security › Settings, is on
by default and is enforced by native code.

`-PnoHibp` compiles `src/nohibp/java` instead of `src/hibp/java`: its
`HibpRanges` is a stub that contacts nothing and names no host, and
`BuildConfig.HIBP` is false, so the plugin refuses the check. The page and
the switch then read « Removed from this build ». No permission changes:
`INTERNET` stays for Odoo and ntfy.

For the Data safety form: the check sends nothing personal. The 5
characters of a hash do not identify the password nor the user; the
service sees only them and, as for any https request, the phone's network
address. Neither the password, its hash nor the answer is stored or
shared.

## What `-PnoNfcTransfer` removes

The file transfer by NFC sends a picture or a song from one ERPLibre phone
to another held against it. The sending phone answers as a card: the main
manifest declares `TransferHceService`, a card emulation service (HCE)
that only the NFC service may bind (`BIND_NFC_SERVICE`), registered for
ERPLibre's own AID in the « other » category, never for payment, and
answered only while the phone is unlocked. With no file armed, it answers
« not sending » and nothing else. `android.hardware.nfc.hce` is declared
not required, so a phone without HCE still installs the app. The main
manifest also declares `TransferShareActivity`, the share entry « ERPLibre
— envoyer par NFC », exported for an `ACTION_SEND` of `image/*` or
`audio/*` only: it shows nothing and hands a stream the sending app granted
to the send screen, which sends it only once armed by the user. A file
above the NFC threshold goes over Wi-Fi Direct: `CHANGE_WIFI_STATE` forms
or joins the group, and the runtime permission asked for that transfer
only is `NEARBY_WIFI_DEVICES` from Android 13, declared `neverForLocation`,
and the precise location (`ACCESS_FINE_LOCATION`, already declared) on
Android 10 to 12.

`-PnoNfcTransfer` stacks the manifest of `src/nonfctransfer`, which removes
the service, the share entry, `CHANGE_WIFI_STATE` and `NEARBY_WIFI_DEVICES`
(`tools:node="remove"`), compiles `src/nonfctransfer/java` instead of
`src/nfctransfer/java`, whose `TransferRadio` stub names no card emulation
nor Wi-Fi Direct class, and sets `BuildConfig.NFC_TRANSFER` to false.
`NFC`, `ACCESS_FINE_LOCATION` and `ACCESS_WIFI_STATE` stay: the NFC card
tool, the notes' geolocation and the Resources page declare them.

## If a Play build keeps levels 1 and 2

These two justifications apply only to a build that keeps levels 1 and 2.
Play may refuse it; the build without realtime is the fallback.

- **The `specialUse` foreground service** (`ChatPushService`): real-time
  messaging from the user's own server. Odoo publishes an encrypted Web Push
  to the user's own ntfy server; the service keeps one connection to it open
  so that a message arrives as soon as it is sent while the app is closed.
  There is no Firebase Cloud Messaging (FCM) path: the server belongs to the
  user, not to a service that could hold an FCM key. `dataSync` does not fit,
  since Android 15 caps it at six hours per 24. The manifest's
  `PROPERTY_SPECIAL_USE_FGS_SUBTYPE` states the same use.
- **`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`** (the system dialog
  `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`): Play's acceptable uses of
  the direct request include an app whose core function is real-time
  messaging that cannot use FCM, which is this case. The request is made only
  when the user picks level 1 or 2; refused, the app says what it costs and
  offers level 3. A device without that dialog gets the system list instead.

## Kept in every build

- **`POST_NOTIFICATIONS`**: the chat notifications, the inbox notifications,
  the summary and the realtime service's notification, on its own channel
  « Realtime chat ». On Android 13 and later it is a runtime permission;
  refused, the options say that nothing can ring.
- **The boot receiver** (`RECEIVE_BOOT_COMPLETED`): `ChatPushBootReceiver`
  re-applies the notification level after a restart or an update, because an
  update stops the permanent service without starting it again, and
  re-schedules the periodic check.
- **The daily security check** (`SecurityWatchJob`): a JobScheduler job, once
  a day, without network constraint, that compares the phone's security
  settings with the last check and posts « Security alerts » for a risky
  change; it needs no permission beyond `RECEIVE_BOOT_COMPLETED` (persisted
  job) and `POST_NOTIFICATIONS`, both already listed.
- **Exact alarms**: the chat uses none. Its periodic checks are JobScheduler
  jobs, and the 10-second hold of the browser setting runs on a one-shot timer
  under its own wakelock. `SCHEDULE_EXACT_ALARM` belongs to the SMS gateway.
- **Cleartext**: refused by default. `network_security_config.xml` allows http
  only for the loopback addresses `localhost`, `127.0.0.1` and `10.0.2.2`.
  `-PlanCleartext` builds a demonstration APK that accepts http on the local
  network, never for distribution.

## Every permission of the merged manifest

The list below is checked against the merged manifest of
`./gradlew assembleDebug -PnoChatRealtime`, read with
`aapt2 dump xmltree --file AndroidManifest.xml app-debug.apk`; a permission
added to the app or to a plugin belongs in this table.

| Permission | What uses it | In a Play build |
|---|---|---|
| `INTERNET` | Odoo, ntfy, bundles; the leaked password check (5 characters of a SHA-1, see `-PnoHibp`) | kept |
| `ACCESS_NETWORK_STATE` | network plugin; level 2 (Wi-Fi); the SMS gateway's retry; the security scans' Wi-Fi network | kept |
| `WAKE_LOCK` | the notification jobs and the hold; local notifications; the security scan service | kept |
| `POST_NOTIFICATIONS` | every notification of the app | kept |
| `RECEIVE_BOOT_COMPLETED` | `ChatPushBootReceiver`; `SmsBootReceiver`; the persisted jobs, `SecurityWatchJob` included | kept (chat, daily security check) |
| `FOREGROUND_SERVICE` | foreground services | kept |
| `FOREGROUND_SERVICE_DATA_SYNC` | speech model download | kept |
| `FOREGROUND_SERVICE_SPECIAL_USE` | `SmsGatewayService`; `SecurityScanService` (user-started security scan); `ChatPushService` in a realtime build | kept for `SecurityScanService`, with its justification; in a `-PnoScanService` build, removed unless levels 1 and 2 stay |
| `FOREGROUND_SERVICE_SPECIAL_USE` | `SmsGatewayService`; `ChatPushService` in a realtime build | removed unless levels 1 and 2 stay |
| `FOREGROUND_SERVICE_MEDIA_PLAYBACK` | the media library's player (`MediaPlaybackService`) | kept |
| `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` | levels 1 and 2 (the direct dialog) | removed without realtime |
| `SCHEDULE_EXACT_ALARM` | the SMS gateway's polling | removed |
| `SEND_SMS` | the SMS gateway | removed |
| `RECEIVE_SMS` | the SMS gateway (STOP replies) | removed |
| `READ_CALL_LOG` | the caller's record, optional | removed |
| `CALL_PHONE` | the phone keypad | to review |
| `READ_PHONE_STATE` | SIM names, the line's state | to review |
| `MODIFY_AUDIO_SETTINGS` | chat calls (audio mode, speakerphone); call audio demonstration | kept |
| `RECORD_AUDIO` | voice notes and voice messages; the microphone of chat calls | kept |
| `MANAGE_OWN_CALLS` | chat calls: self-managed Telecom calls, without the dialer role | kept |
| `FOREGROUND_SERVICE_PHONE_CALL` | `CallForegroundService`, the chat call in progress | kept, with its Play foreground-service declaration to file |
| `FOREGROUND_SERVICE_MICROPHONE` | `CallForegroundService`, the microphone of the chat call in progress | kept, with its Play foreground-service declaration to file |
| `BLUETOOTH_CONNECT` | Android 12+: the connected devices of the Resources page; asked at a chat call's first Bluetooth route (refused, the other routes still work) | kept |
| `CAMERA` | photos, QR code of the ntfy link (plugins) | kept |
| `ACCESS_COARSE_LOCATION` | geolocation of notes | kept |
| `ACCESS_FINE_LOCATION` | geolocation of notes; Wi-Fi Direct of the NFC transfer on Android 10 to 12, asked for a file above the threshold | kept |
| `CHANGE_WIFI_STATE` | Wi-Fi Direct of the NFC transfer (forming or joining the group) | kept; removed by `-PnoNfcTransfer` |
| `NEARBY_WIFI_DEVICES` | Wi-Fi Direct of the NFC transfer, Android 13 and later, `neverForLocation`, asked for a file above the threshold | kept; removed by `-PnoNfcTransfer` |
| `READ_MEDIA_AUDIO` | media library « All phone media », Android 13 and later, asked when turned on | to review |
| `READ_MEDIA_VIDEO` | media library « All phone media », Android 13 and later, asked when turned on | to review |
| `READ_EXTERNAL_STORAGE` | media library « All phone media », Android 12 and earlier (`maxSdkVersion` 32) | kept |
| `WRITE_EXTERNAL_STORAGE` | `@capacitor/filesystem` and `@capacitor/camera`, public folders on Android 12 and earlier (`maxSdkVersion` 32) | kept |
| `USE_BIOMETRIC` | biometric unlock (plugin) | kept |
| `USE_FINGERPRINT` | biometric unlock on older Android (plugin) | kept |
| `QUERY_ALL_PACKAGES` | unknown sources (Device check), App audit, Resources rankings | removed (`-PnoQueryAllPackages`) |
| `ca.erplibre.home.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | androidx.core: protects the app's non-exported dynamic receivers; signature level, no Play declaration | kept |

Play's photo and video permissions policy admits `READ_MEDIA_VIDEO` for an
app whose core use plays the person's videos; otherwise a Play build drops
the « All phone media » source and keeps the folders chosen in the picker.

The comments of the SMS gateway saying that Play's justification « does not
apply » stay: they describe the gateway, which is outside any Play build.

<!-- [fr] -->
# Google Play — justifications et écarts ouverts

L'app s'installe par APK. **Aucune construction prête pour Play n'existe
encore** : cette page consigne ce qu'une construction Play doit laisser de
côté et comment se justifie chaque permission qu'elle garde, pour que rien
dans l'app ne ferme la porte à Google Play.

## Ce que `-PnoChatRealtime` retire, et ce qu'elle garde

`-PnoChatRealtime` retire seulement `ChatPushService`, la connexion permanente
des notifications du clavardage aux niveaux 1 et 2 (sa classe et son entrée de
manifeste, toutes deux dans l'ensemble de sources `realtime`). Le manifeste
principal garde, dans toute construction :

- `SmsGatewayService`, un service de premier plan `specialUse`, avec
  `SmsInboundReceiver`, `SmsBootReceiver` et `SmsWatchdogJob` ;
- `SEND_SMS` et `RECEIVE_SMS` ;
- les permissions d'appel `READ_CALL_LOG`, `CALL_PHONE` et `READ_PHONE_STATE` ;
- `SCHEDULE_EXACT_ALARM` ;
- `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`.

## Ce qu'une variante Play doit retirer (écart ouvert)

Aucune variante Play n'existe. Elle doit retirer, par un manifeste de son
propre ensemble de sources avec `tools:node="remove"` :

- la passerelle SMS : ses sources et ses entrées de manifeste
  (`SmsGatewayService`, `SmsInboundReceiver`, `SmsBootReceiver`,
  `SmsWatchdogJob`) ;
- `SEND_SMS`, `RECEIVE_SMS` et `READ_CALL_LOG`, que Play réserve à l'app de
  SMS ou de téléphone par défaut ; `CALL_PHONE` et `READ_PHONE_STATE` sont à
  revoir avec le clavier téléphonique ;
- `SCHEDULE_EXACT_ALARM`, dont seule la passerelle SMS se sert ;
- `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` quand la construction n'a pas de
  temps réel (`-PnoChatRealtime`) ;
- `QUERY_ALL_PACKAGES` : une construction Play passe `-PnoQueryAllPackages`.

La construction Play décidée pour l'instant laisse tomber les niveaux 1 et 2 :
c'est une construction `-PnoChatRealtime`, qui n'a donc besoin ni du service
`specialUse` du clavardage ni de la dispense de batterie. Les niveaux 3 à 5
tournent sur JobScheduler.

`SecurityScanService` n'est pas dans cette liste : une construction Play le
garde avec la justification ci-dessous, ou le laisse de côté avec
`-PnoScanService`.

## Le service des balayages de sécurité (`specialUse`)

`SecurityScanService` fait tourner les balayages d'Options › Sécurité : les
ports TCP du téléphone lui-même, et les appareils de son propre réseau Wi-Fi.
L'utilisateur lance chaque balayage, confirme le réseau pour un balayage du
réseau local, suit la progression dans la notification « Balayage en cours »
et l'arrête par son action « Arrêter » ; le balayage continue quand l'app
quitte l'écran, ce qu'exige un balayage de tous les ports de chaque appareil.
Aucun autre type de service de premier plan ne couvre un balayage que
l'utilisateur lance sur le téléphone ou sur son propre réseau : ce n'est ni
une synchronisation de données, ni un média, ni une localisation, ni un
appareil connecté. La propriété `PROPERTY_SPECIAL_USE_FGS_SUBTYPE` du
manifeste énonce le même usage. Une construction Play garde le service avec
cette justification.

`-PnoScanService` le retire, pour une construction qui doit s'en passer : le
manifeste de `src/noscanservice` enlève l'entrée du service, et
`BuildConfig.SCAN_SERVICE` devient faux. Un balayage ne tourne alors que tant
que sa page est ouverte ; quitter la page l'arrête, et quitter l'écran
l'interrompt (« interrompu »), sans jamais dire « rien d'exposé ».
`FOREGROUND_SERVICE` et `FOREGROUND_SERVICE_SPECIAL_USE` restent dans cette
construction, puisque le service `specialUse` de la passerelle SMS et les
autres services de premier plan du manifeste principal en ont besoin ; une
variante Play ne retire `FOREGROUND_SERVICE_SPECIAL_USE` qu'une fois qu'il ne
reste aucun service `specialUse`.

Android 17 (API 37) ajoute la permission d'exécution `ACCESS_LOCAL_NETWORK`.
Elle n'est requise qu'une fois l'app ciblant l'API 37 ; l'app cible 36, donc
rien n'est demandé aujourd'hui. Elle couvrirait alors le balayage du réseau
local, la découverte SSH d'Applications, un serveur Odoo du réseau local et
Cast.

## Ce que `-PnoQueryAllPackages` retire

Le manifeste principal déclare `QUERY_ALL_PACKAGES`, pour que la ligne des
sources inconnues du Bilan de l'appareil, l'Audit des applis et les
classements des Ressources voient toutes les applis installées, pas seulement celles qui ont une icône
d'accueil. Play ne la permet qu'aux applis dont la fonction principale en a
besoin. `-PnoQueryAllPackages` empile le manifeste de `src/noallpackages`, qui
retire la permission (`tools:node="remove"`), et met
`BuildConfig.QUERY_ALL_PACKAGES` à false. Chaque lecteur passe par
`PackageVisibility`, qui ne montre alors que les applis de l'écran d'accueil
et l'app elle-même ; chaque liste se dit partielle. Dans Options › Permissions,
la case « Voir toutes les applis installées » est grisée et dit « Retiré de
cette version ». Dans toute autre construction, la même case, cochée par
défaut, arrête l'usage de la permission.

## Ce que `-PnoHibp` retire

Options › Sécurité › Mot de passe divulgué fait un appel à un tiers, et un
seul : l'API de plages Pwned Passwords de Have I Been Pwned
(`api.pwnedpasswords.com`). L'app calcule le SHA-1 d'un mot de passe sur le
téléphone et n'envoie que ses 5 premiers caractères hexadécimaux, en https,
avec l'en-tête `Add-Padding: true` pour que la taille de la réponse ne dise
rien ; les suffixes reçus sont comparés sur le téléphone. Elle ne se fait
qu'après un toucher (mots de passe enregistrés, mot de passe saisi) ou un oui
à la question posée quand une page enregistre un nouveau mot de passe, jamais
en arrière-plan. L'option « Vérifier les mots de passe auprès de Have I Been
Pwned », dans Options › Sécurité › Réglages, est active par défaut et le code
natif la fait respecter.

`-PnoHibp` compile `src/nohibp/java` au lieu de `src/hibp/java` : son
`HibpRanges` est un bouchon qui ne contacte rien et ne nomme aucun hôte, et
`BuildConfig.HIBP` vaut false, si bien que le plugin refuse la vérification.
La page et la case disent alors « Retiré de cette version ». Aucune
permission ne change : `INTERNET` reste pour Odoo et ntfy.

Pour le formulaire Sécurité des données : la vérification n'envoie rien de
personnel. Les 5 caractères d'une empreinte n'identifient ni le mot de passe
ni l'utilisateur ; le service ne voit qu'eux et, comme pour toute requête
https, l'adresse réseau du téléphone. Ni le mot de passe, ni son empreinte,
ni la réponse ne sont gardés ou partagés.

## Ce que `-PnoNfcTransfer` retire

Le transfert de fichier par NFC envoie une image ou une musique d'un
téléphone ERPLibre à un autre posé contre lui. Le téléphone qui envoie
répond comme une carte : le manifeste principal déclare
`TransferHceService`, un service d'émulation de carte (HCE) auquel seul le
service NFC peut se lier (`BIND_NFC_SERVICE`), enregistré pour l'AID propre
à ERPLibre dans la catégorie « other », jamais pour le paiement, et qui ne
répond que quand le téléphone est déverrouillé. Sans fichier armé, il
répond « n'envoie rien » et rien d'autre. `android.hardware.nfc.hce` est
déclaré non requis : un téléphone sans HCE installe quand même l'app. Le
manifeste principal déclare aussi `TransferShareActivity`, l'entrée de
partage « ERPLibre — envoyer par NFC », exportée pour un `ACTION_SEND` de
type `image/*` ou `audio/*` seulement : elle n'affiche rien et confie un
flux que l'appli qui partage a autorisé à l'écran d'envoi, qui ne l'envoie
qu'une fois armé par l'utilisateur. Un fichier au-delà du seuil NFC passe
par le Wi-Fi Direct : `CHANGE_WIFI_STATE` crée ou rejoint le groupe, et la
permission d'exécution demandée pour ce seul transfert est
`NEARBY_WIFI_DEVICES` dès Android 13, déclarée `neverForLocation`, et la
localisation précise (`ACCESS_FINE_LOCATION`, déjà déclarée) sur Android 10
à 12.

`-PnoNfcTransfer` empile le manifeste de `src/nonfctransfer`, qui retire le
service, l'entrée de partage, `CHANGE_WIFI_STATE` et `NEARBY_WIFI_DEVICES`
(`tools:node="remove"`), compile `src/nonfctransfer/java` au lieu de
`src/nfctransfer/java`, dont le bouchon `TransferRadio` ne nomme aucune
classe d'émulation de carte ni de Wi-Fi Direct, et met
`BuildConfig.NFC_TRANSFER` à false. `NFC`, `ACCESS_FINE_LOCATION` et
`ACCESS_WIFI_STATE` restent : l'outil des cartes NFC, la géolocalisation des
notes et la page Ressources les déclarent.

## Si une construction Play garde les niveaux 1 et 2

Ces deux justifications ne valent que pour une construction qui garde les
niveaux 1 et 2. Play peut la refuser ; la construction sans temps réel est le
repli.

- **Le service de premier plan `specialUse`** (`ChatPushService`) : une
  messagerie en temps réel depuis le propre serveur de l'utilisateur. Odoo
  publie un Web Push chiffré sur le propre serveur ntfy de l'utilisateur ; le
  service y garde une connexion ouverte pour qu'un message arrive dès son
  envoi, app fermée. Il n'y a pas de chemin Firebase Cloud Messaging (FCM) :
  le serveur appartient à l'utilisateur, pas à un service qui pourrait tenir
  une clé FCM. `dataSync` ne convient pas, puisqu'Android 15 le plafonne à six
  heures par 24. La propriété `PROPERTY_SPECIAL_USE_FGS_SUBTYPE` du manifeste
  énonce le même usage.
- **`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`** (la boîte de dialogue système
  `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`) : les usages admis par Play
  pour la demande directe comprennent une app dont la fonction première est
  une messagerie en temps réel qui ne peut pas passer par FCM, ce qui est le
  cas ici. La demande ne se fait que quand l'utilisateur choisit le niveau 1
  ou 2 ; refusée, l'app dit ce qu'elle coûte et propose le niveau 3. Un
  appareil sans cette boîte reçoit la liste du système à la place.

## Gardé dans toute construction

- **`POST_NOTIFICATIONS`** : les notifications du clavardage, celles de la
  boîte de réception, le sommaire et la notification du service temps réel,
  sur son propre canal « Clavardage en temps réel ». Sur Android 13 et
  suivants c'est une permission demandée à l'exécution ; refusée, les options
  disent que rien ne peut sonner.
- **Le récepteur de démarrage** (`RECEIVE_BOOT_COMPLETED`) :
  `ChatPushBootReceiver` réapplique le niveau des notifications après un
  redémarrage ou une mise à jour, car une mise à jour arrête le service
  permanent sans le relancer, et replanifie la relève périodique.
- **Le bilan de sécurité quotidien** (`SecurityWatchJob`) : une tâche
  JobScheduler, une fois par jour, sans contrainte réseau, qui compare les
  réglages de sécurité du téléphone au dernier bilan et lève des « Alertes
  de sécurité » pour un changement à risque ; elle ne demande aucune
  permission au-delà de `RECEIVE_BOOT_COMPLETED` (tâche persistante) et de
  `POST_NOTIFICATIONS`, toutes deux déjà listées.
- **Les alarmes exactes** : le clavardage n'en utilise aucune. Ses relèves
  périodiques sont des tâches JobScheduler, et l'attente de 10 secondes du
  réglage du navigateur tourne sur une minuterie unique sous son propre
  wakelock. `SCHEDULE_EXACT_ALARM` appartient à la passerelle SMS.
- **Le texte en clair** : refusé par défaut. `network_security_config.xml`
  n'autorise le http que pour les adresses de boucle locale `localhost`,
  `127.0.0.1` et `10.0.2.2`. `-PlanCleartext` construit un APK de
  démonstration qui accepte le http sur le réseau local, jamais pour la
  distribution.

## Chaque permission du manifeste fusionné

La liste ci-dessous est vérifiée contre le manifeste fusionné de
`./gradlew assembleDebug -PnoChatRealtime`, lu par
`aapt2 dump xmltree --file AndroidManifest.xml app-debug.apk` ; une permission
ajoutée à l'app ou à un plugin a sa place dans ce tableau.

| Permission | Ce qui s'en sert | Dans une construction Play |
|---|---|---|
| `INTERNET` | Odoo, ntfy, bundles ; la vérification des mots de passe divulgués (5 caractères d'un SHA-1, voir `-PnoHibp`) | gardée |
| `ACCESS_NETWORK_STATE` | plugin réseau ; niveau 2 (Wi-Fi) ; reprise de la passerelle SMS ; le réseau Wi-Fi des balayages de sécurité | gardée |
| `WAKE_LOCK` | les tâches des notifications et l'attente ; notifications locales ; le service des balayages de sécurité | gardée |
| `POST_NOTIFICATIONS` | toute notification de l'app | gardée |
| `RECEIVE_BOOT_COMPLETED` | `ChatPushBootReceiver` ; `SmsBootReceiver` ; les tâches persistantes, dont `SecurityWatchJob` | gardée (clavardage, bilan de sécurité quotidien) |
| `FOREGROUND_SERVICE` | services de premier plan | gardée |
| `FOREGROUND_SERVICE_DATA_SYNC` | téléchargement du modèle de parole | gardée |
| `FOREGROUND_SERVICE_SPECIAL_USE` | `SmsGatewayService` ; `SecurityScanService` (balayage de sécurité lancé par l'utilisateur) ; `ChatPushService` dans une construction temps réel | gardée pour `SecurityScanService`, avec sa justification ; dans une construction `-PnoScanService`, retirée sauf si les niveaux 1 et 2 restent |
| `FOREGROUND_SERVICE_SPECIAL_USE` | `SmsGatewayService` ; `ChatPushService` dans une construction temps réel | retirée sauf si les niveaux 1 et 2 restent |
| `FOREGROUND_SERVICE_MEDIA_PLAYBACK` | le lecteur de la bibliothèque média (`MediaPlaybackService`) | gardée |
| `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` | niveaux 1 et 2 (la boîte de dialogue directe) | retirée sans temps réel |
| `SCHEDULE_EXACT_ALARM` | cadence de la passerelle SMS | retirée |
| `SEND_SMS` | la passerelle SMS | retirée |
| `RECEIVE_SMS` | la passerelle SMS (réponses STOP) | retirée |
| `READ_CALL_LOG` | la fiche de l'appelant, facultative | retirée |
| `CALL_PHONE` | le clavier téléphonique | à revoir |
| `READ_PHONE_STATE` | noms des cartes SIM, état de la ligne | à revoir |
| `MODIFY_AUDIO_SETTINGS` | appels du clavardage (mode audio, haut-parleur) ; démonstration audio des appels | gardée |
| `RECORD_AUDIO` | notes et messages vocaux ; le micro des appels du clavardage | gardée |
| `MANAGE_OWN_CALLS` | appels du clavardage : appels Telecom autogérés, sans le rôle de composeur | gardée |
| `FOREGROUND_SERVICE_PHONE_CALL` | `CallForegroundService`, l'appel du clavardage en cours | gardée, avec sa déclaration Play de service de premier plan à déposer |
| `FOREGROUND_SERVICE_MICROPHONE` | `CallForegroundService`, le micro de l'appel du clavardage en cours | gardée, avec sa déclaration Play de service de premier plan à déposer |
| `BLUETOOTH_CONNECT` | Android 12+ : les appareils connectés de la page Ressources ; demandée au premier choix d'une route Bluetooth d'un appel du clavardage (refusée, les autres routes marchent quand même) | gardée |
| `CAMERA` | photos, code QR du lien ntfy (plugins) | gardée |
| `ACCESS_COARSE_LOCATION` | géolocalisation des notes | gardée |
| `ACCESS_FINE_LOCATION` | géolocalisation des notes ; Wi-Fi Direct du transfert NFC sur Android 10 à 12, demandée pour un fichier au-delà du seuil | gardée |
| `CHANGE_WIFI_STATE` | Wi-Fi Direct du transfert NFC (créer ou rejoindre le groupe) | gardée ; retirée par `-PnoNfcTransfer` |
| `NEARBY_WIFI_DEVICES` | Wi-Fi Direct du transfert NFC, Android 13 et plus, `neverForLocation`, demandée pour un fichier au-delà du seuil | gardée ; retirée par `-PnoNfcTransfer` |
| `READ_MEDIA_AUDIO` | bibliothèque média « Tous les médias du téléphone », Android 13 et plus, demandée à l'activation | à revoir |
| `READ_MEDIA_VIDEO` | bibliothèque média « Tous les médias du téléphone », Android 13 et plus, demandée à l'activation | à revoir |
| `READ_EXTERNAL_STORAGE` | bibliothèque média « Tous les médias du téléphone », Android 12 et avant (`maxSdkVersion` 32) | gardée |
| `WRITE_EXTERNAL_STORAGE` | `@capacitor/filesystem` et `@capacitor/camera`, dossiers publics sur Android 12 et avant (`maxSdkVersion` 32) | gardée |
| `USE_BIOMETRIC` | déverrouillage biométrique (plugin) | gardée |
| `USE_FINGERPRINT` | déverrouillage biométrique sur un Android ancien (plugin) | gardée |
| `QUERY_ALL_PACKAGES` | sources inconnues (Bilan de l'appareil), Audit des applis, classements des Ressources | retirée (`-PnoQueryAllPackages`) |
| `ca.erplibre.home.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | androidx.core : protège les récepteurs dynamiques non exportés de l'app ; niveau signature, aucune déclaration Play | gardée |

La politique de Play sur les permissions photo et vidéo admet
`READ_MEDIA_VIDEO` pour une app dont l'usage principal est de lire les
vidéos de la personne ; sinon une construction Play retire la source « Tous
les médias du téléphone » et garde les dossiers choisis dans le sélecteur.

Les commentaires de la passerelle SMS qui disent que la justification de Play
« ne s'applique pas » restent : ils décrivent la passerelle, qui est hors de
toute construction Play.
