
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