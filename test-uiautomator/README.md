# Tests UI par uiautomator (depuis le PC)

Tests de l'app ERPLibre Home pilotés **depuis le PC** par `adb` : le PC lit
l'écran avec `uiautomator dump`, ou dans le DOM de la page sur un APK de
débogage, touche avec `input tap`, tape avec `input text`, capture avec
`screencap`. Python 3.11 ou plus, **bibliothèque
standard seulement** : rien à installer par pip, rien à installer sur le
téléphone.

```bash
cd mobile/erplibre_home_mobile/test-uiautomator
python3 run.py --list                        # les scénarios
python3 run.py migration_history             # un scénario
python3 run.py                               # tous, dans l'ordre, sauf les semi-automatiques
UIA_NFC_CARD=1 python3 run.py nfc_card       # semi-automatique : une carte NFC tenue par une personne
UIA_NFC_CARD=1 python3 run.py nfc_read_actions  # semi-automatique : une carte Wi-Fi écrite, lue, puis ses actions
python3 run.py create_and_sync --serial XYZ  # plusieurs téléphones branchés
python3 run.py sync_stars --verbose          # affiche chaque commande adb
python3 run.py --compare-dump --serial XYZ   # écran actuel : dump uiautomator contre dump DOM, lecture seule
```

Un scénario **semi-automatique** (`nfc_card`, `nfc_read_actions`) demande une personne
pendant le lancement : il ne tourne jamais avec les autres, seulement
quand il est nommé, et `--list` le marque comme tel. Chaque demande
s'affiche dans le terminal dans un cadre, entre deux lignes vides, la
consigne en capitales :

```
    ╔════════════════════════════════════════════════════════════════
    ║ 👉 🪪 POSEZ LA CARTE AU DOS DU TÉLÉPHONE
    ║ Gardez-la en place jusqu'à « Carte écrite et vérifiée. » Attente : 60 s, sans touche à presser.
    ╚════════════════════════════════════════════════════════════════
```

👉 🪪 demande de poser la carte, ✋ de la retirer. Après une demande de
poser la carte, le scénario lit l'écran jusqu'à 60 s, sans touche à
presser, sous un décompte `⏳ en attente de la
carte… N s` : réécrit sur place dans un terminal, une ligne toutes les
10 s dans un journal. L'attente finit par `✅ carte détectée` ou
`❌ rien en 60 s (carte non touchée ?)`. La même boîte (👆) demande de toucher le
capteur d'empreinte quand l'app le réclame.

Tout ce que `run.py` et les scénarios écrivent est dans **une seule
langue**, le français par défaut, l'anglais avec `UIA_LANG=en`. Chaque
vérification se lit `✅ [OK]`, `❌ [ÉCHEC]` ou `⏭ [IGNORÉ]` (`[FAIL]`,
`[SKIP]` en anglais), sous un résumé `== Résumé` (`== Summary`). Les
textes que les scénarios cherchent à l'écran sont ceux de l'app : ils ne
changent pas avec `UIA_LANG`.

Sous chaque vérification qui a envoyé au moins une commande au téléphone,
une ligne dit où son temps est passé : les commandes adb par genre (lectures
DOM, lectures uiautomator, appuis, glissements, saisies, touches,
lancements, autres), leur nombre et leur durée, puis les attentes (pauses
et travail de l'outil), puis l'attente de la personne (Entrée, carte), dont
les lectures faites pendant ce temps ne sont pas comptées au téléphone. Une
lecture DOM abandonnée (page en mouvement, échec) ajoute sa durée sans
compter de lecture, d'où « 0 lecture DOM » ; la lecture uiautomator qui la
remplace compte. La capture d'un échec n'y entre pas.

```
    ✅ [OK] ecrire_carte
    ⏱ 74 s : 9 lectures uiautomator (17,8 s), 7 appuis (5,3 s), 1 saisie (0,8 s), attentes 3,1 s, attente de la personne 42,0 s
```

Code de sortie : `0` rien n'a échoué (une vérification ignorée n'échoue
pas), `1` au moins un échec, `2` le lancement est impossible (scénario
inconnu, aucun téléphone, écran verrouillé).

À chaque échec, une capture d'écran (`.png`) et le dump (`.xml`) vont dans
`out/` (ignoré par git : ils contiennent les données réelles du téléphone).

Les secrets de la configuration (`UIA_SELF_PASSWORD`, `UIA_PEER_PASSWORD`,
`UIA_NTFY_LINK` et son jeton) sont masqués en `***` partout où le test
écrit : lignes `--verbose`, messages d'erreur, résumé, dumps de `out/`. Un
secret n'est jamais un critère de recherche : le champ se retrouve par son
id ou sa place. Une capture d'écran ne se masque pas : une vérification qui
tape un secret (`application_du_banc`, `lien_ntfy`), ou dont l'écran en
montre un, ne garde que le dump.

## Avant de lancer

- Téléphone branché, `adb devices` le montre en `device`, app
  `ca.erplibre.home` installée.
- **Écran déverrouillé, et personne ne touche au téléphone pendant le
  test** : le test lit l'écran entre deux gestes, une main humaine qui ouvre
  un panneau entre-temps le fait échouer ou agir ailleurs. `run.py` réveille
  l'écran et lève un verrouillage sans code ; un code PIN reste à taper à la
  main. Une mise en veille longue (Paramètres Android › Écran) évite que le
  téléphone se verrouille au milieu d'un scénario.
- Pour `create_and_sync`, `sync_stars` et `pull_visible` : l'app connaît
  déjà le serveur.
  Le test ne tape **jamais** d'URL, d'utilisateur ni de mot de passe :
  l'application Odoo existe dans Applications, avec sa base (crayon de
  l'application), et Options › ☁️ Synchronisation Odoo est réglé.
  Seul `bench_setup` tape une application, et seulement pour le banc
  d'essai (voir plus bas).

## Configuration

Fichier `private/mobile/uiautomator.env` à la racine du dépôt ERPLibre
(`private/` n'est jamais commité), lignes `CLÉ=VALEUR`, `#` pour un
commentaire. Une variable d'environnement du même nom l'emporte ;
`UIA_CONFIG=/autre/fichier.env` en lit un autre.

```bash
# private/mobile/uiautomator.env
UIA_SYNC_SERVER=https://odoo.example.com   # le serveur tel que le panneau l'affiche (URL de l'application)
UIA_SYNC_PROJECT=Projet de test            # facultatif : projet de la nouvelle tâche
UIA_SERIAL=                                # facultatif : numéro adb
UIA_LANG=fr                                # facultatif : fr (défaut) ou en, la langue des messages
```

Sans `UIA_SYNC_SERVER`, les vérifications qui synchronisent sont
**ignorées** avec un message qui le dit ; `migration_history` tourne
toujours.

Pour `chat_push` (notifications du clavardage), en plus :

```bash
UIA_CHAT_SERVER=https://odoo.example.com   # facultatif : UIA_SYNC_SERVER par défaut
UIA_CHAT_DB=base_de_test                   # la base, pour les connexions JSON-RPC du PC
UIA_SELF_LOGIN=utilisateur_du_telephone    # le compte de l'app sur ce serveur
UIA_SELF_PASSWORD=…
UIA_PEER_LOGIN=second_utilisateur          # celui qui écrit au téléphone
UIA_PEER_PASSWORD=…
UIA_CHAT_CHANNEL=                          # facultatif : id du discuss.channel ; défaut : la conversation directe des deux
UIA_CHAT_LABEL=                            # facultatif : nom du compte dans l'app s'il n'est pas le 1er label DNS de l'hôte
UIA_ALLOW_HTTP=                            # 1 : accepter un serveur http:// (sinon https seulement)
UIA_CHAT_WAIT_HOURLY=                      # 1 : niveau 4, attendre jusqu'à 65 min le relevé horaire
```

Pour `bench_setup`, le banc d'essai mobile d'ERPLibre (TODO › Exécuter ›
Mobile) écrit lui-même ces clés avec les précédentes, dans son propre
fichier passé par `UIA_CONFIG` :

```bash
UIA_BENCH_SETUP=1                          # sans lui, bench_setup ne fait rien
UIA_NTFY_LINK=erplibre-ntfy:setup?v=1&…    # le lien ntfy à coller pour le compte du banc
```

Pour `nfc_card` et `nfc_read_actions`, les scénarios semi-automatiques :

```bash
UIA_NFC_CARD=1                             # 1, true, yes, oui ou vrai : une personne tient une carte NFC de test
```

Sans elle (ou avec `0`, `non`…), chaque vérification de ces deux scénarios
est ignorée en le disant. `UIA_NFC_CARD=1` passé en variable d'environnement
l'active pour un seul lancement, sans toucher au fichier.

Pour la lecture de l'écran, dans tous les scénarios :

```bash
UIA_FAST_DUMP=0                            # facultatif : 0 (ou false, no, non, faux, off) lit chaque écran par uiautomator
```

Par défaut, l'écran de l'app se lit dans le **DOM** de sa page quand il
le peut (voir Limites › Lecture rapide), les autres écrans par
`uiautomator dump`. `UIA_FAST_DUMP=0` laisse chaque lecture à
`uiautomator dump`. Quand un écran se lit de travers, `--compare-dump`
montre ce sur quoi les deux lectures diffèrent.

Une clé obligatoire absente rend chaque vérification **ignorée** en la
nommant. Les mots de passe ne servent qu'aux connexions du PC ; ils ne
sont jamais affichés.

## Les scénarios

### `migration_history` — lecture seule

Options › Historique des migrations : les migrations de synchro
`2026102201` → `2026102302` sont listées **une fois chacune**, dans l'ordre,
avec la description de la source. La liste est relue à chaque lancement dans
`src/services/migrations/index.ts` (toute migration de cette plage est
vérifiée sans toucher au test). Affiche la version de l'app (`dumpsys
package`) ; signale en `INFO` un APK construit d'une autre révision que la
source.

### `create_and_sync` — écrit une note et une tâche

Notes › Nouvelle note, titre unique ASCII `uia-AAAAMMJJ-HHMMSS`, puis
⋮ › ☁ Cibles et activités… : seul `UIA_SYNC_SERVER` reste sélectionné, seul
**Tâche** est coché, projet par défaut (ou `UIA_SYNC_PROJECT`),
« Synchroniser ». La note doit afficher « Synchronisé — <serveur> » et son
panneau « Lié à #N ». La note et la tâche restent : à supprimer à la main si
voulu.

### `sync_stars` — les ⭐ de la checklist de synchro

Chaque vérification part de l'accueil et crée sa propre note : une peut
échouer sans entraîner les autres.

| ⭐ | Automatisé | Ce que le téléphone prouve |
|----|------------|----------------------------|
| 1 | `etoile1_demarrage` | arrêt puis relance de l'app (données gardées) : l'accueil s'affiche, aucune ligne « Erreur : » |
| 1 | `etoile1_migrations` | même vérification que `migration_history` |
| 3 | `etoile3_resynchro_garde_le_lien` | note liée, titre modifié → « Modifications en attente », toucher ☁ → même « Lié à #N » |
| 4 | `etoile4_premiere_synchro_projet` | « Projet de la nouvelle tâche » proposé, projet choisi, note liée |
| 6 | `etoile6_hors_ligne_une_seule_fois` | mode avion → « En attente d'envoi. » ; mode avion coupé → synchronisée sans toucher, un seul lien |

`etoile6` bascule le mode avion (`cmd connectivity airplane-mode`, Android
11+) et le rétablit toujours ; elle est ignorée si adb passe par le réseau
(le mode avion couperait adb), si le mode avion est déjà actif, ou si un
réseau reste actif en mode avion.

Imprimé en `À LA MAIN : …` à chaque lancement, car impossible sans installer un
APK, sans second serveur ni sans regarder ou modifier le serveur : ⭐2
(données intactes après `adb install -r`), les comptes `note_links` de
l'entrée 2026102201, le côté Odoo des ⭐3, 4 et 6, ⭐5 (deux serveurs), ⭐7
(conflit), ⭐8 (photo, audio, vidéo joints).

### `chat_push` — notifications du clavardage app fermée

Un second utilisateur Odoo (le « pair ») écrit depuis le PC, en
JSON-RPC (`/mail/message/post`), dans une conversation avec l'utilisateur
du téléphone ; l'app, renvoyée en arrière-plan par la touche Accueil
(jamais arrêtée de force), doit le notifier. Ce que le téléphone fait
depuis la notification est vérifié **sur le serveur**, avec la session
JSON-RPC de l'utilisateur du téléphone. Chaque vérification règle ce dont
elle a besoin et peut échouer seule.

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `niveau4`, `niveau1`, `niveau2`, `niveau3`, `niveau5` (dans cet ordre) | le niveau choisi dans Options › Notifications du clavardage ; job 4823 et `ChatPushService` comme le niveau le veut ; le message notifié dans le délai du niveau (1, 2 : 60 s ; 3, 4 : 90 s après un run forcé), aucune notification en 45 s au niveau 5 |
| `service_permanent` | niveau 1 : `ChatPushService` au premier plan sous sa propre notification (id 9103, canal `erplibre_chat_realtime`, « Clavardage en temps réel »), affichée ; niveau 3 : plus de `ChatPushService` ni de cette notification. Celle de la passerelle SMS (id 9101, canal `erplibre_sms_gateway`), présente quand la passerelle tourne, est journalisée et ignorée : elle ne compte jamais pour le clavardage |
| `action_repondre` | « Répondre » dans le volet, texte ASCII tapé : la réponse postée **une seule fois** |
| `action_pouce` | « 👍 » : la réaction ajoutée une seule fois sur le message, puis retirée (ignorée sans le module `erplibre_mobile_chat` 1.5) |
| `action_marquer_lu` | « Marquer lu » : la conversation lue jusqu'au message, 0 non lu |
| `action_muet` | « Muet 1 h » (après un 👍 quand le module 1.5 le met en 3e place) : en sourdine environ 60 min, puis sourdine levée |
| `masque_quand_verrouille` | « Masqué quand verrouillé » : notification PRIVATE avec version écran verrouillé « Nouveau message — <serveur> » si Android masque le contenu sensible, SECRET sinon ; la version écran verrouillé ne contient jamais le message. L'écran n'est jamais verrouillé : un téléphone sans code (le seul que le test saurait déverrouiller) n'entre jamais dans le mode public de SystemUI et affiche tout, quelle que soit la visibilité ; la preuve est la version lue dans `dumpsys notification` |
| `sommaire_sans_ntfy` | compte sans ntfy, niveau 3, run forcé : un seul sommaire « n nouveaux messages — <serveur> », n compté comme l'app sur `/mail/data` ; rien marqué lu sur le serveur |
| `restaurer_niveau` | le niveau lu au départ remis (sinon `À LA MAIN :`) |

Les commandes adb qu'il emploie :

```bash
adb shell input keyevent 3                                   # Accueil : l'app passe en arrière-plan
adb shell dumpsys power ; adb shell dumpsys window           # écran allumé, écran de verrouillage affiché
adb shell input keyevent 224 ; adb shell wm dismiss-keyguard # réveiller, écarter un verrouillage sans code
adb shell dumpsys notification --noredact                    # notifications de l'app, texte en clair
adb shell cmd jobscheduler run -f ca.erplibre.home 4823      # forcer le run périodique (ChatPushJob)
adb shell dumpsys jobscheduler ca.erplibre.home              # job 4823 présent ou non
adb shell dumpsys activity services ca.erplibre.home         # ChatPushService, premier plan, id 9103
adb shell cmd statusbar expand-notifications                 # ouvrir le volet (puis uiautomator dump)
adb shell cmd statusbar collapse                             # le refermer
adb shell dumpsys deviceidle whitelist                       # exemption de batterie (niveaux 1 et 2)
adb shell dumpsys battery                                    # branché ou non (niveau 2)
adb shell settings get secure lock_screen_show_notifications           # masquage Android
adb shell settings get secure lock_screen_allow_private_notifications
```

Au niveau 4, un run ne relève ntfy que si le dernier relevé a une heure ou
plus, et tout run au niveau 3 (ou au niveau 2 hors Wi-Fi et débranché)
enregistre un relevé : `niveau4` passe donc **en premier**. Quitter le
niveau 1 ou 2 pour le 4 relève aussitôt, avant que le message n'existe :
`niveau4` poste son message au niveau 5, qui ne lance rien, puis choisit
le niveau 4 et force le run. Un relevé dans l'heure précédente malgré tout
(téléphone laissé au niveau 3, **scénario relancé** moins d'une heure
après) fait que le run forcé ne dessine rien : la vérification est alors
**ignorée**, sauf avec `UIA_CHAT_WAIT_HOURLY=1` (run forcé toutes les
5 min, 65 min au plus).

Les attentes (45 à 90 s, jusqu'à 65 min) dépassent le délai de mise en
veille de l'écran : avant chaque étape qui touche l'écran (Options, le
volet), le test réveille le téléphone et écarte un écran de verrouillage
**sans code**. Avec un code PIN, un schéma ou un mot de passe, garder
l'écran allumé pendant le lancement (`adb shell settings put global
stay_on_while_plugged_in 7`, téléphone branché, à remettre ensuite à la
valeur lue par `settings get global stay_on_while_plugged_in`) ; sinon ces
étapes échouent en nommant l'écran verrouillé. Au niveau 2, le téléphone branché en USB écoute en temps réel ;
sinon un run forcé suit.

Avant de lancer (le test ne le fait pas) : l'application Odoo 18 de
`UIA_CHAT_SERVER` existe dans l'app, connectée en `UIA_SELF_LOGIN` ; ntfy
est réglé pour ce compte (sauf pour `sommaire_sans_ntfy`, qui demande un
compte **sans** ntfy : relancer avec `UIA_CHAT_SERVER` pointant un tel
compte) ; les notifications sont permises à l'app ; pour les niveaux 1 et
2, l'exemption de batterie est accordée (choisir le niveau 1 une fois à la
main et accepter) ; aucun navigateur de l'utilisateur du téléphone n'est
ouvert sur le serveur (ou « Sonner tout de suite ») ; le choix d'écran
verrouillé du compte n'est pas « Jamais affiché ».

Écrit sur le serveur : un message `uia-…` du pair par vérification
(gardé) ; la conversation directe, par `channel_get`, si elle n'existait
pas et que `UIA_CHAT_CHANNEL` est vide ; depuis le téléphone, une réponse
`uia-reply-…` (gardée), un 👍, la lecture jusqu'au message, une sourdine
d'une heure ; depuis le PC, pour défaire : le 👍 retiré
(`/mail/message/reaction`), la sourdine levée (`/discuss/settings/mute`,
0 minute) ; un retrait qui échoue laisse une ligne `À LA MAIN :` qui nomme le
message ou la conversation.

Les lectures faites au nom de l'utilisateur du téléphone ne marquent rien
lu : le 👍 se compte dans le Store de `/discuss/channel/messages` appelé
avec `around` (le modèle `mail.message.reaction` n'est lisible que par
`base.group_system`).

Remis en place : le niveau, le choix d'écran verrouillé, le 👍, la
sourdine, le volet. Pas remis : les messages et la
lecture faite par « Marquer lu ». `action_muet` est ignorée si la
conversation est déjà en sourdine (sa date ne pourrait être remise).

### `bench_setup` — ajoute l'application du banc d'essai

Lancé par le banc d'essai mobile d'ERPLibre ; sans `UIA_BENCH_SETUP=1`,
chaque vérification est **ignorée** (« seul le banc lance bench_setup »),
de sorte qu'un lancement de tous les scénarios contre un autre serveur
n'ajoute rien. Chaque vérification est idempotente :

- `application_du_banc` : si Services › Applications n'a pas déjà
  (`UIA_CHAT_SERVER`, `UIA_SELF_LOGIN`), le formulaire d'ajout est rempli
  (adresse, utilisateur, mot de passe et, sous « Synchronisation Odoo »,
  `UIA_CHAT_DB`) puis envoyé. Si l'app demande la biométrie, **toucher le
  capteur** : l'attente dure 60 s, puis la vérification échoue.
- `option_http` : pour un serveur `http://` avec `UIA_ALLOW_HTTP=1`, le
  dialogue ℹ de l'application dit si l'app refuse http ; alors seulement,
  Options › Synchronisation Odoo › « Autoriser http » est coché, une fois.
  L'option vaut pour toute l'app.
- `serveur_joignable` : le dialogue ℹ affiche la version du serveur, preuve
  que l'app le joint (en https : qu'elle fait confiance à l'autorité du
  banc).
- `lien_ntfy` : ne tourne que si `serveur_joignable` a réussi. La liste
  du clavardage s'ouvre d'abord, pour que l'app demande la version du banc
  et le compte parmi ses comptes de clavardage. La carte du compte du banc
  se trouve ensuite par les noms que l'app peut lui donner (premier label
  DNS, hôte avec son port, hôte/base, « label · utilisateur ») ; un nom
  qu'une autre application de la liste peut porter aussi est refusé, et
  la vérification échoue (« plusieurs applications partagent le nom du
  banc ») plutôt que de coller le lien sur le compte d'un autre.
  `UIA_NTFY_LINK` est tapé dans Options › Notifications du clavardage ›
  « Coller le lien » de cette carte. Si un autre compte n'a pas de ntfy,
  « Appliquer aussi aux comptes sans ntfy » (coché à chaque ouverture de
  la section) doit se lire décoché avant « Appliquer » : une case qui
  expose son état est décochée puis relue ; une case qui n'en expose
  aucun (un `<label>` qui l'enveloppe) se lit dans le DOM par les outils
  de développement de la WebView (APK de débogage seulement, voir
  Limites), est décochée puis relue là ; si eux non plus ne répondent
  pas, la vérification échoue avant toute application, et le lien se
  pose alors **à la main** : décocher la
  case, coller `UIA_NTFY_LINK` sur la carte du banc, Appliquer. Les
  comptes sont relus ensuite et un lien arrivé ailleurs fait échouer la
  vérification.

Chaque vérification après la première est ignorée si une précédente a
échoué. Les autres applications sont seulement lues : aucun bouton de leur
ligne n'est touché, et sur celle du banc, seul ℹ. Deux cartes sous le même
nom du banc font échouer `lien_ntfy` plutôt que de choisir ; l'une des deux
applications se retire à la main.

### `nfc_ui` — les écrans de l'outil NFC

Téléphone seulement : un émulateur n'a pas de lecteur NFC, et l'outil
affiche alors « Ce téléphone n'a pas de lecteur NFC. ». Ne vérifie que ce
que Vitest ne voit pas, sur la vraie WebView et le vrai plugin ; aucune
carte n'est touchée. Chaque vérification part de l'accueil :

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `options_outil_et_engrenage` | Options, lu jusqu'en bas, montre « Cartes NFC » et aucune entrée « Réglages NFC » ; « Cartes NFC » ouvre l'outil, son ⚙ ouvre les réglages (lus, jamais changés) |
| `ecriture_texte_jauge_portee` | Écrire › Texte › Continuer, un texte tapé : la jauge « Place utilisée » avec sa taille en octets, et la ligne « Sur un autre téléphone, il faut une app NFC » |
| `point_geo_trois_formats` | Écrire › Point géographique montre les trois formats : OpenStreetMap, Google Maps, `geo:` |
| `point_geo_osm_par_defaut` | le lien OpenStreetMap est le format choisi, lu sur le bouton radio, sinon dans le DOM (APK de débogage) ; ignorée si aucun des deux n'expose l'état |
| `armer_puis_annuler` | « Écrire sur la carte » ouvre l'écran d'approche « En attente de la carte » ; « Annuler » le ferme et désarme (« Écrire sur la carte » redevient actif) |
| `modele_survit_au_redemarrage` | un modèle `uia-nfc-AAAAMMJJ-HHMMSS` enregistré est encore listé après l'arrêt et la relance de l'app, puis supprimé |
| `capture_ajouter_a_une_note` | « Ajouter à une note » d'une lecture de l'historique ouvre le choix de la note ; l'écran, dans le thème actuel du téléphone, va en PNG dans `out/`, puis le choix est refermé par son bouton « Ajouter à une note ». Ignorée si l'historique est désactivé ou ne contient aucune lecture qui offre cette action |

Sans NFC activé dans le téléphone, ou avec l'outil désactivé dans
Réglages NFC, chaque vérification après la première est ignorée avec la
note de l'outil ; le test n'active rien. Pendant `armer_puis_annuler`,
**aucune carte près du téléphone** : une carte touchée dans ces secondes
serait écrite.

Écrit : un modèle sur le téléphone, supprimé par la même vérification ;
un modèle qu'elle n'a pas pu supprimer laisse une ligne `À LA MAIN :` qui le
nomme. Rien vers un serveur.

### `nfc_transfer_ui` — les écrans du transfert de fichier par NFC

Téléphone seulement, comme `nfc_ui`. Ne vérifie que les écrans, sur la
vraie WebView et le vrai plugin : aucun échange NFC n'est automatisé.
Chaque vérification part de l'accueil :

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `options_ligne_et_hub` | Options, cherché sur « transfert », montre la ligne « Transfert NFC », qui ouvre le hub ; une fois son état lu, il montre « Recevoir » et « Envoyer un fichier » |
| `recevoir_attend_puis_annuler` | « Recevoir » ouvre l'écran de réception, qui attend : « Approchez le dos de ce téléphone de celui qui envoie. », encore affiché deux secondes plus tard (l'écran montre ce texte avant que la réception ait démarré ; remplacé par un échec, la vérification échoue) ; le retour le quitte, ce qui coupe le mode lecteur |
| `reglages_par_defaut` | le ⚙ du hub ouvre « Réglages du transfert », dont les deux tailles lisent « 1 Mo » et « 50 Mo » (lues, jamais changées) ; ignorée si une taille lit un autre choix (le réglage de ce téléphone) ou si le dump ne donne pas la valeur de la liste. Les valeurs par défaut elles-mêmes sont fixées par Vitest : cette vérification prouve que les deux listes affichent une taille |
| `envoyer_sans_fichier` | « Envoyer un fichier » offre « Choisir une image ou une musique » ; touché, le sélecteur de documents d'Android s'ouvre devant l'app, puis le retour, pressé jusqu'à six fois (le sélecteur rouvre le dernier dossier et remonte d'un dossier par retour), le ferme sans rien choisir |

Sans NFC, NFC désactivé, hors Android ou sur un APK `-PnoNfcTransfer`, le
hub montre une note au lieu de ses boutons : les vérifications qui en ont
besoin sont ignorées avec cette note, et le test n'active rien. Sur
Android 7 à 9, l'écran de réception demande le stockage : la demande est
fermée par retour et la vérification ignorée, aucune permission n'est
accordée. Pendant `recevoir_attend_puis_annuler`, **aucun autre téléphone
près de celui-ci** : un téléphone qui envoie, touché dans ces secondes,
offrirait son fichier.

Les échanges entre deux téléphones sortent en lignes `À LA MAIN :`, la
liste des essais à faire à la main avec deux téléphones ERPLibre :

- une photo JPEG d'environ 100 Ko envoyée et reçue, rangée dans
  Images › ERPLibre › Reçus, les deux téléphones vibrent ; une musique MP3
  d'environ 1 Mo, débit et temps restant plausibles ;
- téléphones éloignés vers 50 % puis rapprochés : la reprise aboutit et le
  fichier s'ouvre, même quand la reprise passe en petites trames ;
  « Annuler » sur le récepteur pendant qu'ils sont éloignés : l'émetteur
  le dit au contact suivant ; un autre téléphone ERPLibre qui n'envoie
  rien, touché vers 50 % : la réception partielle est gardée ;
- « Refuser » : rien n'est enregistré ; « Vérifier l'appareil » sur les
  deux : mêmes codes, l'envoi attend « Code identique » ; un récepteur
  limité à 10 Mo et un fichier de 25 Mo : seul « Refuser » ;
- l'émetteur verrouillé, ou passé à l'accueil, n'envoie rien, et de
  nouveau une fois déverrouillé ou revenu ; l'écran du récepteur éteint
  pendant un transfert, puis rallumé et déverrouillé : reprise, et aucun
  message de balise inconnue sur l'émetteur (Android 15 et plus) ; un
  troisième téléphone pendant un transfert est dit occupé, l'émetteur
  offre « Recommencer avec ce téléphone » ; le hub ne montre pas la note
  sur un autre service NFC ; l'outil NFC lit encore une carte après ces
  essais ;
- Android 10 ou plus, une musique de 20 Mo : Wi-Fi Direct proposé, la
  permission demandée une fois, le contact revient seul après le
  dialogue, les téléphones peuvent s'éloigner et le transfert reste en
  Wi-Fi Direct s'ils se touchent de nouveau ; permission refusée, Wi-Fi
  coupé sur l'un ou l'autre ou localisation coupée (Android 10 à 12) :
  NFC sans question ni attente, et les deux écrans disent la même raison
  et que c'est plus lent ; Wi-Fi coupé en cours : un contact continue en
  NFC ; un téléphone Android 9 demande le stockage avant tout contact,
  reçoit 2 Mo en NFC, et un fichier de 5 Mo en NFC avec « Ce téléphone
  (Android 9 ou moins) ne peut pas utiliser le Wi-Fi Direct » ;
  facultatif : rien n'atteint le port du transfert depuis le Wi-Fi
  habituel de l'émetteur ;
- « Ouvrir » après une réception : la photo dans la visionneuse du
  téléphone, la musique dans le lecteur d'ERPLibre, aussi sur un
  récepteur Android 9 ; l'historique de l'accueil, reçus et envoyés,
  gardé après l'arrêt de l'appli, y compris un transfert fini une fois
  son écran quitté ;
  « Ajouter à la galerie ERPLibre » d'une photo reçue : une note « Reçu
  par NFC — <nom> » dans Applications › Galerie, puis « Dans la galerie » ;
  une photo supprimée du téléphone dite supprimée ; « Supprimer » et
  « Tout effacer » ne suppriment aucun fichier ;
- un APK `-PnoNfcTransfer` : « Retiré de cette version », aucune entrée
  « ERPLibre — envoyer par NFC » au partage, aucun service ERPLibre dans
  les réglages NFC du système.

N'écrit rien. Rien vers un serveur.

### `maps` — les écrans Cartes, leurs sources, zones, traces, profils et mesures

Vérifie ce que Vitest et un navigateur sans écran ne voient pas : que la
WebView du téléphone **dessine** chaque carte, lu sur les pixels de
l'écran comme une personne la voit. Le cadre d'une carte est le canevas
de MapLibre, que les deux lectures nomment « Map » ; `screencap` brut
(sans `-p`) donne les pixels, dont une grille de 40 × 40 points est lue
à l'intérieur du cadre, loin des boutons ronds empilés le long de son bord
droit (profil, nord, suivi, aide : 20 % de la largeur laissés de côté) et de
l'attribution et du bandeau des mesures en bas (30 % de la hauteur laissés
de côté). Un cadre absent ou de hauteur nulle, un cadre à plus de 90 % sombre
(canevas noir, ou fond sombre de la page derrière un canevas qui ne dessine
rien) ou d'une seule couleur à plus de 97 % (fond du style avant ses
tuiles, fond clair de la page) n'est pas une carte ; la carte a 45 s
pour charger ses tuiles du réseau. Une seule couleur ni sombre ni
presque blanche (de l'eau, un bois au zoom de la rue), gardée 10 s,
compte comme une carte : la ligne le dit, pour qu'une personne regarde.
L'aperçu d'une trace, cadré sur une ligne courte, tolère 99 %. Chaque vérification part de l'accueil :

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `ecran_cartes` | la carte « Cartes » de l'accueil ouvre l'écran : « Cartes », « Zones hors ligne », « Sources de carte », « Traces » ; la source active est lue pour être remise à la fin |
| `carte_openstreetmap` | OpenStreetMap (tuiles matricielles) rendue active dans Sources de carte : l'écran Cartes la dessine |
| `zones_openstreetmap` | Zones hors ligne la dessine, nomme la source et refuse les téléchargements hors ligne |
| `carte_openfreemap` | OpenFreeMap (style vectoriel) rendue active : l'écran Cartes la dessine |
| `zones_openfreemap` | Zones hors ligne la dessine, la nomme et estime la zone cadrée en tuiles et en Mo ; aucune zone créée |
| `zone_telechargee_supprimee` | OpenFreeMap active, la zone que cadre la carte, ramenée à un seul zoom (« Zoom maximal » mis au minimum) quand elle demande plus de 4 parties, est créée sous le nom `UIA zone AAAAMMJJ-HHMMSS` ; chaque partie est lancée puis attendue jusqu'à « Téléchargée », 90 s au plus ; une tuile en échec, un fichier de style manquant ou l'alerte « Erreur de zone hors ligne : … » font échouer la vérification. La zone est supprimée ensuite quoi qu'il arrive, la confirmation acceptée seulement si elle la nomme ; une zone restée laisse une ligne `À LA MAIN :` |
| `formulaire_source` | « Ajouter une source » refuse un nom vide (« Un nom est requis. ») ; « Annuler » ferme le formulaire, la liste garde ses sources ; rien d'enregistré |
| `enregistrer_depuis_cartes` | « Enregistrer » : « Pause », « Arrêter » et la distance et la durée en direct ; un simple toucher sur « Arrêter » n'arrête rien ; « Pause » montre « Reprendre » ; « Verrouiller l'écran » pose le verrou, sous lequel un toucher sur « Reprendre » et le Retour d'Android ne changent rien ; la poignée glissée jusqu'au bout de sa piste le lève ; « Arrêter » maintenu 1,6 s ramène « Enregistrer », encore là 2 s après le relâchement, et liste la nouvelle trace, plus « en cours » |
| `trace_dans_une_note` | une note `UIA trace AAAAMMJJ-HHMMSS` reçoit une trace par son bouton « Trace » (sous « Plus ») : « Pause » et « Arrêter » ; arrêtée après 12 s par « Arrêter » maintenu, elle garde sa ligne de statistiques ; son aperçu dessine la trace si le GPS a donné des points, sinon lit « Aucun point enregistré. » (lu dans le DOM, APK de débogage) ; l'aperçu ouvre l'écran Cartes, carte dessinée |
| `partage_trace` | la feuille de partage de cette note liste la trace « 🗺️ nom — 0.00 km — 0:00:00 » ; « Fermer » la ferme, rien n'est partagé |
| `menu_trace` | dans cette note, l'entrée de la trace ne montre pas « Où est cette trace ? », et son ⋯ l'offre, avec « Déplacer vers une autre note… » et sans « Dans la note « … » » ; le choix de note, cherché par le titre de la note de l'enregistrement depuis Cartes, y déplace la trace une fois sa confirmation ouverte sur « Elle quitte « … » et s'ajoute à la fin de « … » » ; dans la liste de Cartes, la même trace n'a pas de bouton « Où est « … » ? », et son ⋯ offre « Où est cette trace ? » et lit alors « Dans la note « … » » avec ce titre, et « Annuler » le ferme ; un libellé compte dans le texte comme dans la description d'accessibilité ; rien ne part vers un serveur, sauté sans ces deux notes |
| `profil_auto` | le profil actif est lu dans « Réglages de la carte », puis « Auto » est choisi par le bouton rond « Choisir un profil » ; en suivant la position (« Suivre la position » touché seulement si le DOM lit le suivi coupé), la carte s'incline à 60° en 20 s au plus (`data-pitch` de la vue, lu dans le DOM, APK de débogage ; sur un APK de publication : « non vérifié ») ; sans position dessinée (`data-position` de la vue), la vérification est ignorée. Le profil lu au départ est remis quoi qu'il arrive (sinon `À LA MAIN :`) |
| `reglages_carte` | « Réglages de la carte » liste Marche, Vélo et Auto, un seul « Actif », et le choix du nord (« Nord géographique (vrai) », « Nord magnétique ») ; le Retour d'Android ramène à Cartes |
| `guide_gestes` | le bouton rond « Aide sur les gestes » ouvre le guide « Gestes sur la carte » sur « Fiche 1 sur 7 » ; « Suivant » montre « Fiche 2 sur 7 », « Recentrer » ; « Fermer » le ferme et l'écran Cartes revient |
| `tableau_de_bord` | le bandeau des mesures, touché, ouvre le tableau de bord plein écran : « Tableau de bord » et « Vitesse » ; le Retour d'Android le ferme et l'écran Cartes revient. Un bandeau replié (« Afficher les mesures ») est déplié pour l'atteindre, puis replié par « Masquer les mesures » quoi qu'il arrive (sinon `À LA MAIN :`), puisque l'app garde cet état |
| `calibration_boussole` | « Réglages de la carte » › « Calibrer la boussole » montre le titre et la ligne « Précision : … », ou « Ce téléphone n'a pas de boussole. » ; le niveau lu est journalisé, et « C'est bon » s'il s'affiche, sans jamais échouer, car les deux suivent le capteur du téléphone ; le Retour d'Android ramène aux réglages |
| `notes_supprimees` | les deux notes des enregistrements sont supprimées par le mode édition de la liste, ce qui retire aussi leurs points |

Le guide des gestes s'ouvre de lui-même avec l'écran Cartes tant qu'il
n'a jamais été fermé ni laissé ouvert en quittant l'écran : chaque
ouverture de l'écran le ferme par « Fermer » quand il s'y montre, que le
relevé montre l'écran sous lui ou seulement le dialogue modal, pour que
les autres vérifications atteignent l'écran.

Un cadre absent, écrasé ou vide cite aussi les tailles lues dans le DOM
quand l'APK sert DevTools : la vue de la carte, le conteneur où MapLibre
dessine et sa position CSS, le canevas, par exemple « conteneur 386×0
(position relative) ».

Un enregistrement déjà en cours au départ n'est jamais touché : les deux
vérifications qui enregistrent sont alors ignorées. Un enregistrement que
le test a lancé est arrêté même quand sa vérification échoue. La demande
de position que fait l'écran Cartes se ferme par retour, ce qui ne refuse
rien (Android 11 et plus) : la carte s'affiche sans position. Celle qu'un
enregistrement exige (localisation, notifications) n'est jamais
répondue : la vérification qui la rencontre est ignorée, à relancer une
fois la demande répondue à la main. Pour un aperçu avec sa trace, lancer
le scénario dehors, GPS actif.

Imprimé en `À LA MAIN : …` à chaque lancement, car seule une personne qui
bouge le téléphone le voit : en marchant, l'icône de position tourne avec
la direction de la marche ; à l'arrêt, elle suit la boussole quand on
tourne le téléphone ; profil Auto, téléphone debout sur un support de
voiture, la direction reste juste en roulant ; écran mis en veille sur
Cartes, la boussole s'arrête (batterie) et reprend au réveil.

Les gestes à plusieurs doigts de la carte s'impriment aussi en `À LA MAIN :`,
car `adb shell input` n'injecte qu'un seul doigt : 3 doigts glissés vers le
haut ou le bas inclinent la carte (bulle « Inclinaison N° »), vers la
gauche ou la droite ne font rien et ne déplacent pas la carte ; un toucher
à 2 doigts dézoome d'un cran ; un toucher à 3 doigts recentre.

Les mesures en conditions réelles aussi : le tableau de bord en paysage
sur un support d'auto reste lisible et garde l'écran allumé au-delà du
délai de mise en veille, qu'il retrouve une fois fermé ; un grand 8 tracé
avec le téléphone en faisant pivoter le poignet amène « Précision : bonne »
en 5 à 10 s, puis « C'est bon » ; en
roulant, la vitesse du bandeau suit celle de l'auto et lit 0 km/h à un feu
rouge ; écran éteint sur la page de calibration, la boussole s'arrête.

Écrit : deux notes portant une trace, supprimées par la dernière
vérification (une note non supprimée laisse une ligne `À LA MAIN :` qui la
nomme) ; une zone, ses tuiles et ses fichiers de style, téléchargés
d'OpenFreeMap dans ses limites puis supprimés avec elle (les tuiles
qu'une autre zone couvre restent) ; la source active et le profil actif,
remis comme ils ont été lus (sinon `À LA MAIN :`). Télécharge des tuiles du réseau, comme
l'écran. Aucune source enregistrée ; rien vers un serveur.

### `nfc_card` — carte NFC, semi-automatique

Lancé seulement quand il est nommé **et** que `UIA_NFC_CARD` est activée.
Une personne tient une carte NFC **de test** : son contenu est remplacé.
Les demandes s'affichent dans le terminal, encadrées : **👉 🪪 POSEZ** la
carte au dos du téléphone, ou **✋ RETIREZ**-la. Une carte n'est relue que
lorsqu'elle quitte le champ du téléphone puis y revient : chaque « posez »
suit un « retirez ». Un « retirez » dont l'étape a besoin pour continuer
attend la touche Entrée, sans limite de temps ; une entrée qui n'est pas
un terminal (tube, tâche sans console) ou qui est fermée fait échouer
l'étape aussitôt, puisque le scénario exige une personne au terminal. Un
« posez » attend la carte 60 s au plus sous un décompte, puis échoue en
nommant l'étape et ce que l'écran devait montrer. Chaque étape ne tourne
que si la précédente a réussi ; un échec de l'étape a ou b finit par la
ligne `✋ Retirez la carte du téléphone.`, pour que le lancement suivant
parte sans carte sur le téléphone.

| Étape | Vérification | Ce que la personne fait | Ce qui est prouvé |
|-------|--------------|-------------------------|-------------------|
| 0 | `preparer_carte` | ✋ « RETIREZ LA CARTE DU TÉLÉPHONE », puis Entrée | l'étape ne touche pas au téléphone, et l'arrêt de l'app vient après elle |
| a | `ecrire_carte` | 👉 🪪 « POSEZ LA CARTE AU DOS DU TÉLÉPHONE », gardée en place jusqu'à « Carte écrite et vérifiée » (60 s) ; après `✅ Carte écrite et vérifiée`, ✋ « RETIREZ LA CARTE DU TÉLÉPHONE », puis Entrée | seulement après la première Entrée, l'app arrêtée (`am force-stop`) puis relancée à l'accueil, pour qu'aucun écran d'un lancement précédent ne reste devant ; Écrire › Texte, le texte `UIA NFC AAAAMMJJ-HHMMSS`, « Ouvrir ERPLibre au toucher » coché (son aide s'affiche), « Écrire sur la carte » ; la carte écrite et relue égale : le titre de l'écran d'approche devient « Carte écrite et vérifiée » (une app construite avant ce titre garde « Approchez la carte » : sa ligne de résultat « Carte écrite et vérifiée. » fait foi). « Terminé », amené en vue, ferme l'écran. Une carte écrite sans relecture (carte neuve formatée) fait échouer l'étape : relancer avec la même carte. Une écriture en échec est quittée par « Retour ». Sans carte à temps, l'écriture est annulée. L'attente de la seconde Entrée compte dans l'étape |
| b | `carte_recue` | 👉 🪪 « POSEZ LA CARTE DE NOUVEAU AU DOS DU TÉLÉPHONE » (60 s) ; ensuite ✋ « RETIREZ LA CARTE : VOUS N'EN AVEZ PLUS BESOIN », sans Entrée | l'app d'abord ramenée à son accueil, puis renvoyée à l'arrière-plan (Accueil d'Android) : une carte n'ouvre « Carte reçue » d'elle-même que depuis l'accueil, les Réglages NFC ou /nfc/… ; ERPLibre s'ouvre sur « Carte reçue » avec ce texte, au besoin après l'aller-retour par l'accueil (voir Limites). Sur tout autre écran, la carte n'amène que l'avis jaune « Contenu NFC reçu, non vérifié. » : il fait échouer l'étape aussitôt, et il n'y a rien à toucher, pas même « Ouvrir » : le test ferme l'avis (un avis resté sur l'accueil est fermé avant Accueil d'Android), à défaut l'arrêt forcé de l'étape a au lancement suivant |
| c | `note_de_la_carte` | rien : l'étape se passe de carte | « Nouvelle note » : la liste des notes contient une note de ce titre, qui s'ouvre avec ce titre ; elle est ensuite supprimée par le mode édition de la liste (l'app peut demander le capteur biométrique). Une note non supprimée laisse une ligne `À LA MAIN :` qui la nomme |

La carte reste loin du téléphone jusqu'à la première consigne « POSEZ LA
CARTE » : une carte qui porte un message NDEF, approchée alors qu'aucun
écran d'ERPLibre ne lit en mode lecteur (outil NFC fermé, app relancée),
fait proposer par Android un **choix d'app** (« Continuer avec
ERPLibre », « Une seule fois », « Toujours »), qui se met devant tous les
écrans que les étapes cherchent :

```
    ╔════════════════════════════════════════════════════════════════
    ║ ✋ RETIREZ LA CARTE DU TÉLÉPHONE
    ║ Scénario semi-automatique : la carte de test sera réécrite, jamais verrouillée.
    ║ Gardez-la en main, loin du téléphone, jusqu'à la consigne « Posez la carte ».
    ║ Appuyez sur Entrée une fois la carte retirée.
    ╚════════════════════════════════════════════════════════════════
```

Si ce choix paraît quand même, il est **annulé par la touche retour**,
jamais répondu : aucune app n'est choisie ni retenue par défaut. La ligne
`⚠ Android a proposé un choix d'app : une carte était trop près du
téléphone ; éloignez-la.` le signale. Il est cherché à chaque lecture de
l'écran des étapes a, b et c, attente d'une carte comprise
(`android.watch_chooser`) : un appui suit toujours une lecture, donc le
choix est annulé avant qu'un appui ne puisse tomber dessus ; trois fois
par étape au plus, puis l'étape échoue en disant qu'une carte reste près
du téléphone. Le retour à
l'accueil qui précède chaque scénario (`reset_to_home`) l'annule de la
même façon, trois fois au plus.

L'assistant d'écriture garde en bas de page un pied fixe (la ligne de
résumé et « Continuer », ou « Enregistrer » et « Écrire sur la carte »)
par-dessus le contenu : une tuile, une case ou une ligne qui passe
dessous figure dans le dump mais reste couverte. `nfc_card` et `nfc_ui`
font défiler la page entre la barre de titre et ce pied, jamais sur lui,
jusqu'à ce que le centre de l'élément soit au-dessus du pied, puis le
touchent ou le lisent. Une tuile d'écrivain se reconnaît à son libellé en
tête du texte du bouton, suivi de son aide (« Texte Texte brut ; … »).

L'écran d'approche couvre tout l'outil, pied et barre de navigation
compris, et défile seul. Il se reconnaît à son titre (id
`nfc-approach-title`), quoi qu'il dise : « Approchez la carte » pendant
l'attente et l'écriture, puis le résultat (« Carte écrite et vérifiée »,
« Carte écrite, non vérifiée », « Échec de l'écriture »). Le résultat se
lit dans l'écran d'approche seulement : l'outil dessous répète le dernier
résultat, caché. Une fois l'écriture finie, le résultat et les boutons
peuvent tomber sous le bas de l'écran, où la WebView donne au bouton des
bornes vides : « Terminé », « Retour », « Réessayer » et « Annuler » sont
amenés en vue par de courts glissements dans l'écran d'approche, puis
touchés, et l'étape attend que son titre ait quitté le dump.

Écrit : le texte et l'enregistrement ERPLibre sur la carte ; une note sur
le téléphone, supprimée à l'étape c. La carte n'est **jamais verrouillée
ni effacée**, rien d'autre n'est supprimé, rien ne va vers un serveur.

### `nfc_read_actions` — actions d'une carte lue, semi-automatique

Lancé seulement quand il est nommé **et** que `UIA_NFC_CARD` est activée,
avec les demandes encadrées et les attentes de `nfc_card`. Une personne
tient une carte NFC **de test** : son contenu est remplacé par un réseau
Wi-Fi. Chaque étape ne tourne que si la précédente a réussi.

| Étape | Vérification | Ce que la personne fait | Ce qui est prouvé |
|-------|--------------|-------------------------|-------------------|
| 0 | `preparer_carte` | ✋ « RETIREZ LA CARTE DU TÉLÉPHONE », puis Entrée | comme `nfc_card` |
| a | `ecrire_wifi` | 👉 🪪 POSEZ, gardée jusqu'à « Carte écrite et vérifiée » ; ✋ RETIREZ, puis Entrée | l'app arrêtée puis relancée ; Écrire › Wi-Fi, le réseau `UIA-NFC-AAAAMMJJ-HHMMSS` et un mot de passe de test inventé ; « Écrire sur la carte » demande « Secrets sur la carte », accepté seulement quand son message ne nomme que le mot de passe Wi-Fi ; la carte écrite et relue égale ; « Terminé » |
| b | `lire_carte` | 👉 🪪 POSEZ ; ✋ « RETIREZ LA CARTE : VOUS N'EN AVEZ PLUS BESOIN », puis Entrée | l'onglet « Lire » : « Dernière carte lue » montre le réseau ; l'Entrée vient avant tout appui, pour qu'aucune relecture ne redessine la vue pendant les étapes suivantes |
| c | `partager_sans_mot_de_passe` | rien | la lecture offre « Partager… » et « Générer un QR », et pas « Sur une carte NFC » (l'écran NFC laisse cette action à l'écran QR et à l'historique) ; « Partager… » › « En texte » pose la question du mot de passe en nommant le réseau ; « Retirer », puis le choix de partage d'Android fermé par retour ; son aperçu ne porte jamais le mot de passe |
| d | `generer_un_qr` | rien | « Générer un QR » ouvre le générateur QR, le champ du réseau rempli ; « Afficher le QR code » montre une sortie qui offre « Sur une carte NFC » (non touché) |

Écrit : le réseau sur la carte ; sur le téléphone, la lecture dans
l'historique NFC et une ligne « QR généré », gardées. La carte n'est
**jamais verrouillée ni effacée** ; jamais touchés : « Se connecter »,
« Copier le mot de passe », « Effacer une carte », « Verrouiller cette
carte », « Inclure ».

### `qr_generate` — générer des QR codes

Options › QR code › Générer. Chaque vérification part de l'accueil et peut
échouer seule ; les textes sont uniques à la seconde :

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `texte_jauge_plein_ecran` | Texte, `UIA QR AAAAMMJJ-HHMMSS` tapé : la jauge « Place utilisée » donne sa taille et les versions v10 à v25, « v10 · se lit de loin » cochée ; « Afficher le QR code » montre « QR code prêt » et le résumé « Texte · <texte> · N octets » ; « Plein écran » ouvre la couche, son ✕ la ferme |
| `partager_annuler` | « Partager » ouvre la feuille « Partager ce contenu » : « Annuler », « En image QR », « En texte », dans cet ordre ; « Annuler » la ferme sans choix de partage d'Android |
| `wifi_texte_sans_mot_de_passe` | Wi-Fi, le réseau `UIA-QR-AAAAMMJJ-HHMMSS` et un mot de passe de test inventé (affiché par l'œil, pour se relire) ; « Partager » › « En texte » pose « Inclure le mot de passe Wi-Fi ? » en nommant ce réseau ; « Retirer », puis le choix de partage d'Android, fermé par retour ; son aperçu porte le réseau et jamais le mot de passe ; aucun « Le partage a échoué » |
| `historique_qr_genere` | l'onglet « Historique » liste une ligne « QR généré » pour le texte et une pour le réseau de ce lancement ; ignorée si l'historique est désactivé dans Réglages NFC, ou si aucune vérification n'a fait de QR code |

La feuille de partage est fixée au bas de la fenêtre, par-dessus la barre
de navigation de l'app : ses boutons sont touchés là où le dump les montre,
sans défiler.

Écrit : les lignes « QR généré » de ce lancement, gardées dans l'historique.
Rien ne part vers une autre app : aucune cible du choix de partage n'est
touchée. Ni « Imprimer », ni « Enregistrer comme modèle », ni « Sur une
carte NFC », ni « Inclure ».

### `note_share` — partager une note

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `feuille_de_partage` | Notes › Nouvelle note `UIA partage AAAAMMJJ-HHMMSS`, « Ajouter du texte » `UIA texte AAAAMMJJ-HHMMSS` ; Options de la note › Partager montre « Tout », « Titre et étiquettes » et le titre, l'entrée, les options, les formats « Texte simple » et « Markdown », les modes « Texte et fichiers » et « Archive .zip », « Partager », « Copier », « Imprimer / PDF », « En QR » et « Fermer » ; « Fermer » la referme sans rien partager |
| `partager_en_texte` | la note rouverte, sa feuille de nouveau : « Texte simple » choisi si le DOM montre un autre format, puis remis ; « Partager » amène le choix de partage d'Android, fermé par retour ; un aperçu de texte porte l'entrée ; la feuille reste, sans dialogue d'erreur, et « Fermer » la referme |
| `note_supprimee` | la note supprimée par le mode édition de la liste (l'app peut demander le capteur biométrique) ; ignorée si aucune note n'a été créée ; une note non supprimée laisse une ligne `À LA MAIN :` qui la nomme |

La feuille enregistre son format et son mode à chaque changement. Le mode
reste celui du téléphone : « Archive .zip » écrit une archive dans le
cache de l'app avant le choix d'Android. Un format que le dump n'expose
pas (lecture uiautomator) est laissé tel quel.

Écrit : une note sur le téléphone, supprimée par `note_supprimee`. Ni
« Copier », ni « Imprimer / PDF », ni « En QR » ; rien ne part vers une
autre app ni vers un serveur.

### `options` — recherche, favoris, récents et mode développeur de la page Options

Options, la page en sections. Chaque vérification part de l'accueil et peut
échouer seule ; une ligne est reconnue à son id HTML (`qr`, `language`,
`keep-awake`…), qui est son resource-id :

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `recherche_filtre` | « QR » (majuscules) garde « QR code » et cache « Langue » ; « ecran » (sans accent) trouve « Mise en veille » par son mot-clé « écran allumé » ; « zzuia » montre « Aucune option ne correspond à « zzuia ». » et aucune ligne ; le champ vidé rend la page |
| `epingler_desepingler` | une ligne de route hors des favoris, prise parmi des candidates (« Traduction », « Processus », « Transcription audio »…) : son étoile (« Épingler : … ») la met dans Favoris, touchée de nouveau (« Retirer des favoris : … ») elle en sort ; sur un téléphone sans favori, Favoris dit comment épingler avant et après |
| `mode_de_tri` | le mode de départ est lu sur le bouton de tri (« Tri : … »), présent avec ou sans favori ; deux candidates épinglées, le bouton passe à « Alphabétique », les favoris se lisent alors dans l'ordre des noms, et « Réordonnable » part de cet ordre ; « Ranger » les liste dans cet ordre avec « Glissez une poignée… », « Terminé » rend les pastilles ; le mode de départ est remis. **Ignorée** si ce mode est « Réordonnable » : entrer dans « Réordonnable » réécrit toujours l'ordre à la main par l'ordre des noms (règle du propriétaire), et l'ordre trouvé reste intact. Depuis un autre mode, l'ordre à la main gardé d'avant est remplacé, ordre que la page ne peut plus montrer de toute façon. Le glisser-déposer n'est pas vérifié (geste trop fragile par `input`) |
| `recents_deux_outils` | deux lignes de route hors des favoris ouvertes l'une après l'autre, puis Options de nouveau : Récents les montre, la dernière ouverte d'abord |
| `mode_developpeur` | lecture seule, sur le téléphone tel que trouvé. Mode développeur éteint : « Activer mode dev » est là et la ligne « Mode développeur » non. Actif : plus d'« Activer mode dev » ; « Mode développeur » montre « Actif » et ouvre sa page, qui liste « Base de données » avec son bouton « Ouvrir » et offre « Désactiver le mode développeur » (ou dit qu'un build de développement garde le mode actif) ; la touche retour ramène aux Options. Ni déverrouillage ni désactivation : la confirmation est un dialogue natif, et l'un comme l'autre changerait le téléphone |

Une vérification qui épingle désépingle, et celle qui change le mode de tri
le remet, dans un `finally`. Écrit : deux usages dans les récents des
Options (`options.recents`), que l'interface ne permet pas de retirer ; les
favoris et leur mode de tri restent tels que trouvés. Aucun réglage d'une
ligne n'est touché : seulement les étoiles, les boutons de tri et « Ranger »
et le champ de recherche. Le mode développeur reste tel que trouvé.

### `resources` — la page Ressources système, lecture seule

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `sections_ressources` | Options › 📊 Ressources système montre ses quatre familles, Système, Énergie, Matériel et Connectivité, et ses treize sections : Système, Puce et mémoire, Stockage, Batterie et charge, Port USB, Écran, Son et micros, Boutons et vibreur, Caméras et lampe, Capteurs, Autres composants, Réseaux, Localisation (GPS) ; aucun des deux guides n'y figure, ils s'ouvrent depuis Options › Sécurité & appareil |
| `tout_ouvrir` | « Tout ouvrir » ouvre toutes les sections : les sept qui montrent un texte dès leur ouverture le montrent (Classement des applis, Mémoire vive, Courant et charge, Caractéristiques, Réglages du son, Boutons du téléphone, Caméras), attendu 15 s |
| `sur_cette_page` | toutes les sections ouvertes, les boutons « Énergie » puis « Connectivité » de « Sur cette page » amènent chacun le titre de leur famille entièrement à l'écran, sous le haut de la page, sans aucun glissement après le toucher |
| `tout_fermer` | « Tout fermer » replie toutes les sections : aucun de ces sept textes ne reste, et les treize titres de section sont toujours là |
| `niveau_batterie` | la section Batterie et charge, ouverte si elle est repliée, montre une ligne « Niveau » dont la valeur se lit « N % » (0 à 100) ; « Non disponible » est consigné et passe |
| `port_usb` | la section Port USB, ouverte si elle est repliée, répond par sa carte « Courant et charge » : sa ligne « Charge » se lit « En charge », « Se décharge », « Branché, ne charge pas », « Pleine » ou « Inconnue » (attendue 15 s tant que la carte lit « … ») ; « Non disponible » fait échouer ; la charge, le courant et la ligne « Débogage USB » sont consignés, « Ouvrir les options pour les développeurs » n'est jamais touché |
| `classements` | le bouton Classement des applis de Système ouvre l'écran à trois sections ; la mémoire PSS de chaque processus d'ERPLibre se lit « N Mo » ou « Non disponible » ; l'accès aux données d'utilisation manquant est consigné et passe, jamais accordé |

Les valeurs des capteurs en direct et la liste des satellites demandent une
main qui bouge le téléphone et un ciel dégagé ; les classements qui se
remplissent au retour du réglage, une fois l'accès aux données
d'utilisation accordé, demandent une main dans ce réglage ; le port USB
avec un câble, un ordinateur ou un appareil OTG branché demande une main
qui branche ; ce que TalkBack lit après un bouton de « Sur cette page »
demande une oreille : sept lignes `À LA MAIN :`. Rien n'est modifié ni
accordé. La page garde les sections ouvertes : elles restent comme les
vérifications les laissent, toutes repliées après `tout_fermer`, puis
celles que les suivantes ouvrent.

### `data_map` — où sont mes données

Options › Synchronisation & Odoo › « Où sont mes données ? ». La WebView
liste aussi les éléments sous l'écran : un seul dump tient toute la page,
lue sans défiler. L'état est attendu jusqu'à ce que la page ait lu les
tables du téléphone (« Seulement sur ce téléphone » ou la ligne d'erreur
de lecture). Chaque vérification peut échouer seule :

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `guide_complet` | le guide montre les huit actions : « Synchroniser », « Hors ligne ou serveur injoignable », « Opération refusée ou bloquée », « Supprimer partout », « Oublier sur ce téléphone », « Supprimer une trace », « Couper l'envoi des traces », « Sans serveur » |
| `etat_par_serveur` | soit « Aucun serveur configuré… » et aucun serveur, soit chaque serveur avec ses trois lignes « Notes », « Tâches », « Traces GPS » de trois compteurs (« Synchronisées », « En attente », « En erreur ou bloquées ») ; puis « Seulement sur ce téléphone » avec « Notes : » et « Traces GPS : » ; échoue sur la ligne d'erreur de lecture |
| `inspecteur_note` | Notes › Nouvelle note `UIA donnees AAAAMMJJ-HHMMSS` ; rouverte, ses options puis ℹ « Où sont ses données ? » montrent « Où est cette note ? » avec « Seulement sur ce téléphone. » ou l'état d'un serveur ; « Fermer » le referme |
| `note_supprimee` | la note supprimée par le mode édition de la liste (l'app peut demander le capteur biométrique) ; ignorée si aucune note n'a été créée ; une note non supprimée laisse une ligne `À LA MAIN :` qui la nomme |

Écrit : une note sur le téléphone, supprimée par `note_supprimee`. Rien
n'est synchronisé : la page et l'inspecteur ne font que lire les tables du
téléphone.

### `pull_visible` — un changement fait dans Odoo, vu dans la note ouverte

Écrit une note et une tâche, comme `create_and_sync` : la note
`uia-pv-AAAAMMJJ-HHMMSS` part en tâche vers `UIA_SYNC_SERVER`, son
numéro lu en « Lié à #N ». Puis le **PC** se connecte par JSON-RPC à ce
serveur et **remplace la description de la tâche** par un paragraphe
`UIA ajouté depuis Odoo`. Contrairement à `create_and_sync` et
`sync_stars`, le PC écrit donc ici dans un enregistrement du serveur.

| Vérification | Ce que le téléphone prouve |
|--------------|----------------------------|
| `bandeau_apres_pull` | dans la note ouverte, ⋯ › « Ramener depuis Odoo » finit sur « Note mise à jour depuis … » ; la feuille fermée, le bandeau « Mis à jour depuis Odoo : … » montre « Voir », « Annuler » et son ✕ « Fermer » (lu dans ses 10 s) |
| `liste_sans_pastille` | de retour à la liste, la note y est sans la pastille « Mis à jour » : elle était ouverte pendant le pull ; ignorée quand le pull n'a rien ramené |

Clés : `UIA_SYNC_SERVER` (et `UIA_SYNC_PROJECT`, comme pour
`create_and_sync`), puis la connexion du PC : `UIA_CHAT_DB`,
`UIA_SELF_LOGIN`, `UIA_SELF_PASSWORD` — le compte du téléphone sur ce
serveur, pour que la tâche soit la sienne — et `UIA_ALLOW_HTTP` pour un
serveur `http://`. Une de ces clés absente (sauf les deux facultatives)
ignore le scénario avant de toucher au téléphone.

`UIA_CHAT_DB` doit être la base de `UIA_SYNC_SERVER` : le scénario
l'emprunte à `chat_push` et ne le vérifie pas. Une autre base fait
échouer la connexion du PC **après** la création de la note et de la
tâche : `bandeau_apres_pull` est alors en échec, pas ignoré (et
`liste_sans_pastille` ignorée).

Écrit : une note sur le téléphone et une tâche sur le serveur, gardées
toutes deux (à supprimer à la main si voulu), et la description de cette
tâche, remplacée une fois. Ni « Voir », ni « Annuler », ni ✕ n'est
touché ; rien n'est supprimé.

### `hardware` — les cartes du matériel, leurs tests, les guides et Lampe

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `materiel` | Options › 📊 Ressources système, section Caméras et lampe ouverte si elle est repliée : au moins une carte « Caméra <id> · <orientation> », et soit la ligne « Capteur de profondeur (ToF / lidar) » d'une caméra, soit la ligne qui dit qu'aucun capteur de profondeur n'est ouvert aux applis ; les ids des caméras sont consignés |
| `fiche` | sections Puce et mémoire, Batterie et charge et Écran ouvertes si elles sont repliées, la page montre les cartes Puce, Mémoire vive, Batterie et Caractéristiques, dans cet ordre, chacune répondue par sa première ligne (attendue 15 s tant qu'elle lit « … ») ; une carte absente, encore en lecture ou à « Non disponible » fait échouer ; les types de mémoire vive que la puce prend en charge sont consignés quand la carte les nomme |
| `ecran_reglages` | section Écran ouverte si elle est repliée, la carte Réglages répond : sa ligne « Mise en veille » se lit en délai, « Jamais » ou « Non disponible » (attendue 15 s tant qu'elle lit « … ») ; la luminosité en %, le délai, la lumière ambiante et le droit de changer la luminosité sont consignés, rien n'est touché |
| `curseur_luminosite` | dans la même carte, le curseur « Luminosité » est là, actif quand l'appli peut changer la luminosité, désactivé quand « Autoriser la modification » s'affiche ; une ligne « Non disponible » à sa place est consignée et passe ; le curseur n'est pas déplacé |
| `son_reglages` | section Son et micros ouverte si elle est repliée, la carte Réglages du son répond : sa ligne « Ne pas déranger » se lit « Désactivé », « Prioritaires seulement », « Alarmes seulement », « Silence total » ou « Non disponible » (attendue 15 s tant qu'elle lit « … ») ; cette ligne, le mode de sonnerie, le volume de la musique et la case du micro sont consignés, rien n'est touché |
| `curseur_volume` | dans la même carte, le curseur « Musique et médias » est là avec sa valeur « N / M », désactivé seulement quand la note du volume fixe s'affiche ; une ligne « Non disponible » à sa place est consignée et passe ; le curseur n'est pas déplacé |
| `micros` | dans la même section, la carte « Micros » répond par son titre « Micros (N) » (attendu 15 s tant qu'il se lit « Micros » seul) ; « Non disponible » fait échouer ; le nombre et la place de chaque carte « Micro N · place » montrée sont consignés, « Tester » n'est pas touché |
| `micro_test` | l'accès au micro déjà accordé, « Tester » du premier micro affiche le vumètre « Niveau du micro » et devient « Arrêter le test », qui l'arrête : le vumètre s'en va et « Tester » revient ; une ligne d'échec du test fait échouer ; sans l'accès, ou sans micro listé, la vérification est ignorée, car « Tester » demanderait l'accès |
| `boutons` | section Boutons et vibreur ouverte si elle est repliée, la carte « Boutons du téléphone » répond : sa ligne « Touches détectées » se lit (attendue 15 s tant qu'elle lit « … ») ; la carte à « Non disponible » fait échouer ; cette ligne et les cases du test sont consignées, « Démarrer le test » n'est pas touché |
| `test_boutons` | « Démarrer le test » devient « Arrêter le test » ; Volume + et Volume −, envoyés par adb, allument chacun leur case, « appuyé ✓ · N fois » ; « Arrêter le test » ramène « Démarrer le test », et Retour revient de nouveau en arrière. Volume + passe d'abord, sauf quand un volume est à son maximum et aucun à 0 ; les volumes de « Réglages du son » sont lus avant et après, et celui qui a bougé est consigné pour être remis à la main |
| `guide_reparation` | la ligne « Guide de réparation » des Options, sous « Sécurité & appareil », ouvre le guide : son titre, « Votre téléphone » et « Diagnostiquer avant d'ouvrir » ; le bouton iFixit, recherche du modèle ou page d'accueil, est consigné |
| `guide_taille_texte` | dans le même guide, « Agrandir le texte » devient « Diminuer le texte » une fois touché, puis « Agrandir le texte » au second toucher ; la taille n'est pas gardée, la page reste comme elle s'est ouverte |
| `guide_verifier` | le « Vérifier › » du vibreur, dans le même guide, ouvre Ressources avec le titre de la carte « Vibreur » entièrement à l'écran, sans aucun glissement : la page défile seule jusqu'à la carte |
| `guide_retour` | le retour Android depuis là ramène au guide avec ce même « Vérifier › » entièrement à l'écran, sans aucun glissement : le guide revient à la carte vérifiée plutôt qu'en haut de page |
| `guide_systeme_libre` | la ligne « Installer un système libre » des Options ouvre le guide, dont la ligne « État du chargeur d'amorçage » se lit dans l'un des six états ; l'état et la ligne « Déverrouillage OEM » sont consignés |
| `lampe` | la ligne Lampe des Options ouvre sa page, dont l'état se lit « Allumée », « Éteinte », « Indisponible : … » ou « Pas de lampe sur ce téléphone » ; l'état est consigné |

Le scénario ne touche jamais l'interrupteur de la lampe, son curseur,
le curseur de luminosité, sa case, « Autoriser la modification », les
curseurs de volume, le mode de sonnerie, « Couper le micro »,
« Autoriser l'accès Ne pas déranger », « Aperçu », « Tester » du
vibreur, « Relire », un lien, « Copier » ni le bouton des options pour
les développeurs : il laisserait le flash, l'écran ou le son dans un
état que le propriétaire n'a pas choisi, un aperçu demande la caméra, un
lien quitte l'appli et une copie remplace le presse-papiers. Deux tests
tournent : « Tester » du premier micro, seulement si l'accès au micro est
déjà accordé, rien n'est enregistré ; et le test des boutons, avec
Volume + et Volume − envoyés une fois chacun, pour que le volume qu'ils
déplacent revienne où il était. Tout ce qui allume la lampe, ouvre un
aperçu, fait vibrer, change la luminosité, un volume, le mode de
sonnerie ou le micro, demande une voix, un doigt ou une main sur un
bouton, des écouteurs branchés, ouvre un lien ou les réglages, et la
comparaison de la fiche avec celle du fabricant sortent en lignes
`À LA MAIN :`.

### `speaker_test` — le test des haut-parleurs, sans son

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `carte_haut_parleurs` | Options › 📊 Ressources système, section Son et micros ouverte si elle est repliée, la page défilée jusqu'à la carte : son titre « Test des haut-parleurs », le rappel de baisser le volume et les boutons « Gauche », « Droite », « Les deux », « Balayage 100 Hz → 10 kHz » et « Boucle micro » s'affichent ; les boutons vus et la présence d'« Écouteur d'appel », qui dépend du téléphone, sont consignés, jamais exigés |

Aucun bouton de la carte n'est touché : un test jouerait un son, et
« Boucle micro » demanderait le micro puis enregistrerait. Chaque son
entendu du côté nommé, l'écouteur d'appel entendu à l'oreille seulement,
la boucle qui demande le micro une fois et rejoue 3 s, et TalkBack qui
lit chaque étape sortent en lignes `À LA MAIN :`. N'écrit rien.

### `screen_test` — le test de l'écran, quitté par retour

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `pixels_morts` | Options › 📊 Ressources système, section Écran ouverte si elle est repliée, la page défilée jusqu'à la carte « Test de l'écran » : « Pixels morts » ouvre le plein écran sur « Couleur 1 sur 5 : noir… », un toucher au milieu de l'écran passe à « Couleur 2 sur 5 : blanc… », et la touche retour rend la carte, qui lit « Arrêté à la couleur 2 sur 5. » |
| `grille` | « Grille tactile » montre sa consigne ; après retour, la carte lit « N cases jamais touchées sur N : … », toutes les cases restées blanches |
| `multitouch` | « Multi-touch » montre sa consigne ; après retour, la carte lit « Jusqu'à 0 doigts à la fois. » |

Chaque vérification appuie sur retour dans son propre `finally` tant
qu'une consigne du plein écran se lit encore : aucune ne laisse l'écran
couvert. Les pixels morts cherchés sur chaque couleur, la grille
coloriée d'un doigt, dix doigts comptés, les images fantômes sur le gris,
les barres qui reviennent après retour, TalkBack qui lit chaque étape,
les bords en navigation par gestes et la rangée du haut sous une encoche
sortent en lignes `À LA MAIN :`. N'écrit rien.

### `charger_test` — le testeur de chargeur, une mesure sans enregistrer

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `mesure` | Options › 📊 Ressources système, section Port USB ouverte si elle est repliée, la page défilée jusqu'à la carte « Testeur de chargeur et de câble » : « Mesurer 30 s » lance une mesure, et la carte, lue sans défiler 45 s au plus, finit sur un verdict (« Lent », « Correct » ou « Rapide ») avec son courant moyen « N mA », ou sur la ligne d'une inconnue |

« Branchez un chargeur, puis mesurez. », ce que lit un téléphone en adb
sans fil, et toute autre inconnue sont journalisés et passent : le
scénario prouve que la mesure finit sur un résultat, pas ce que vaut le
chargeur. « Enregistrer » n'est jamais touché, l'historique reste tel
quel. Deux câbles comparés par leur nom dans l'historique, un chargeur
secteur plus rapide que le port d'un ordinateur et un téléphone sans
mesure du courant qui dit « Inconnue » sortent en lignes `À LA MAIN :`.
N'écrit rien.

### `hardware_report` — le rapport matériel, aperçu seul

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `apercu` | Options › 📊 Ressources système, « Rapport matériel › » en tête de page : la page « Rapport matériel » montre un aperçu texte qui porte « == Système == » et « == Réseaux == », aucun texte de la page ne se lit comme une adresse MAC, et « Partager » est affiché |
| `json` | « JSON » change l'aperçu en JSON, qui porte `"format": "erplibre-hardware-report"`, toujours sans adresse MAC |

« Partager » n'est jamais touché : la feuille de partage quitterait
l'app. La feuille qui offre les deux fichiers, une appli de courriel qui
les joint tous deux sans nom de Wi-Fi ni de Bluetooth, et TalkBack qui lit
l'aperçu sortent en lignes `À LA MAIN :`. N'écrit rien.

### `keep_awake` — « Empêcher la mise en veille » : case et drapeau d'écran

Options, la recherche « ecran », la ligne « Mise en veille » ouverte. La
case se lit dans le DOM (APK de débogage, lecture rapide active) ; un
`uiautomator dump` n'en donne pas l'état, et les deux vérifications sont
alors ignorées. Le drapeau est `KEEP_SCREEN_ON` sur la fenêtre de l'app,
lu par `dumpsys window windows` :

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `six_touchers` | à l'ouverture, la case et le drapeau s'accordent ; la case est touchée six fois, et après chaque toucher les deux passent à l'autre état en 2 s au plus |
| `revisite` | retour à l'accueil, la ligne rouverte : la case montre l'état laissé par le dernier toucher, et le drapeau s'accorde. La case lit alors le choix enregistré, que la réponse du plugin a écrit : une app dont le plugin répond l'état d'avant l'appel échoue ici |

Six touchers ramènent la case à son état de départ ; un échec en cours de
route la retouche jusqu'à cet état, sinon une ligne `À LA MAIN :` le dit.
Écrit : le choix « Empêcher la mise en veille », remis. Aucune note, aucun
autre réglage, rien vers un serveur.

### `home_custom` — Personnaliser l'accueil : raccourci affiché, ordre, raccourci à soi, carte, page au démarrage, remis

Options, la recherche « accueil », la ligne « Personnaliser l'accueil ».
L'état des interrupteurs se lit dans le DOM (APK de débogage, lecture
rapide active) ; sans lui, les vérifications qui changent l'accueil sont
ignorées :

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `page` | la page liste les huit raccourcis, chacun avec son interrupteur ; leur ordre et leurs états sont lus et gardés |
| `nouvelle_basculee` | l'interrupteur de « Nouvelle » touché passe à l'autre état ; l'accueil montre alors les cartes des raccourcis allumés, dans l'ordre de la page (« Téléphone » avec ou sans : le rôle de composeur n'est pas lu) ; retouché, l'accueil revient comme au départ |
| `ordre` | « Descendre » du premier raccourci l'échange avec le second, l'accueil suit cet ordre ; « Monter » le remet |
| `raccourci_a_soi` | « Ajouter un raccourci », le type « Page d'Options », la recherche « langue », la cible « Langue » : l'accueil montre sa carte après les autres raccourcis à soi, les raccourcis intégrés inchangés ; son bouton « Retirer » l'enlève. Ignorée si l'accueil a déjà ce raccourci, qui reste alors |
| `carte_info` | l'interrupteur de la carte « Appareil et sécurité » touché passe à l'autre état ; l'accueil montre alors les cartes d'information allumées, dans leur ordre fixe ; retouché, l'accueil revient comme au départ. Ignorée si la lecture ne donne pas l'état des interrupteurs des cartes |
| `page_demarrage` | le bouton « Notes » de « Page au démarrage » touché (« Accueil » si « Notes » est déjà choisi) se lit coché ; l'app, arrêtée puis relancée, s'ouvre sur cette page ; la page lue à l'ouverture est choisie de nouveau. Ignorée si la lecture ne donne pas l'état des boutons |

Un échec en cours de route remet les interrupteurs, l'ordre, le raccourci
à soi et la page au démarrage, sinon une
ligne `À LA MAIN :` le dit. Écrit : la disposition de l'accueil
(`home_layout`), remise comme trouvée ; l'app est arrêtée et relancée une
fois. Aucune note, rien vers un serveur.

### `graphic` — Apparence : thèmes, accents et polices, choix remis

Options cherchée sur « Apparence », la section dépliée. Chaque vérification
part de l'accueil et peut échouer seule. Le choix coché se lit par
l'accessibilité, sinon dans le DOM d'un APK de débogage :

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `choix_listes` | les huit thèmes (« Clair », « Coloré », « Sépia », « Clair contraste élevé », « Anthracite », « Nuit », « Bleu nuit », « Noir OLED ») et les six polices, chaque police de lecture avec son public (« Atkinson Hyperlegible » « Basse vision », « OpenDyslexic » « Dyslexie », « Lexend » « Fluidité de lecture ») ; les sept couleurs d'accent (« Celle du thème », « Vert », « Bleu », « Violet », « Rose », « Orange », « Turquoise ») se montrent sans rien toucher ; le thème, la police et l'accent cochés sont lus et gardés, ainsi que la couleur personnalisée quand « Personnalisée » est offerte, lue dans le champ hexadécimal de la roue, refermée par « Annuler » |
| `themes_nouveaux` | « Sépia », « Clair contraste élevé », « Noir OLED » et « Bleu nuit », touchés tour à tour, se lisent cochés ; l'écran de chacun est enregistré en PNG sous `out/` |
| `polices_nouvelles` | les trois polices de lecture de la même façon |
| `accent_garde` | une couleur touchée se lit cochée, une capture PNG ; un thème de l'autre famille (« Nuit » depuis un thème clair, « Clair » depuis un sombre), puis le thème de départ, choisis tour à tour, lisent cette couleur cochée, une capture pour chacun : changer de thème garde l'accent |
| `accent_perso` | « Choisir une couleur personnalisée » ouvre la roue ; une couleur inventée tapée dans son champ hexadécimal, « Appliquer » touché, « Personnalisée » se lit cochée, une capture PNG |
| `choix_remis` | le thème, la police et l'accent lus au départ se lisent cochés de nouveau |

Chaque vérification qui change de choix remet, dans un `finally`, le thème,
la couleur personnalisée, l'accent et la police lus par `choix_listes` ;
sans eux (un APK de version dont la WebView ne donne pas l'état coché),
elle est ignorée et rien ne change. Écrit : les préférences `color_theme`,
`font_family`, `accent_color` et `accent_custom`, laissées telles que
trouvées, sauf sur un téléphone qui n'avait pas de couleur personnalisée :
l'app n'offre pas de l'oublier, la couleur inventée reste donc offerte sous
« Personnalisée », non choisie, et le journal le dit. Les captures se
regardent à l'œil : le scénario ne lit pas les couleurs.
### `security` — la page Sécurité et le guide des bonnes pratiques, lecture seule

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `page` | la ligne Sécurité des Options ouvre la page, qui montre sa carte « Par où commencer » et l'outil « Bonnes pratiques » |
| `bonnes_pratiques` | « Lire les bonnes pratiques › » ouvre le guide sur son titre et son premier sujet, « Votre compte ERPLibre » ; « Sur cette page » liste le dernier, « Téléphone perdu ou volé » |
| `taille_texte` | dans le guide, « Agrandir le texte » devient « Diminuer le texte » une fois touché, puis « Agrandir le texte » au second toucher ; la taille n'est pas gardée |
| `bilan` | « Voir le bilan › » ouvre le Bilan de l'appareil, qui montre sa ligne « OK : n · À corriger : n · Inconnu : n », sa première ligne « Verrouillage de l'écran » et un état en mots |
| `reseau` | l'outil « Réseau Wi-Fi courant » ouvre le bilan du réseau, qui montre sa ligne « OK : n · À corriger : n · Inconnu : n », sa première ligne « Wi-Fi courant » et un état en mots |
| `serveurs` | l'outil « Serveurs Odoo et TLS » ouvre la vérification des serveurs, qui montre un bouton « Vérifier › » par serveur, ou dit qu'aucun serveur n'est configuré |
| `appli` | l'outil « Sécurité de l'appli ERPLibre » ouvre le bilan de l'appli, qui montre sa ligne « OK : n · À corriger : n · Inconnu : n », sa première ligne « Base de données locale » et un état en mots |
| `ports_telephone` | l'outil « Ports du téléphone » ouvre le balayage des ports ; « Balayer les ports » balaie les ports TCP du téléphone lui-même jusqu'à « Balayage terminé », puis la page montre la ligne qui dit qu'ERPLibre n'ouvre aucun port et un état en mots ; rien ne sort du téléphone. Sur Android 13 et plus, la demande d'autorisation des notifications du premier balayage est écartée par retour, ce qui ne refuse rien |
| `reseau_local` | l'outil « Réseau local » ouvre le balayage du réseau local, qui montre ses deux modes « Appareils et services à risque » et « Appareils et tous les ports » ; aucun n'est touché, rien ne contacte le réseau |
| `option_applis` | la ligne « Permissions » des Options s'ouvre sur la case « Voir toutes les applis installées » ; la case n'est jamais touchée, rien n'est écrit |
| `audit_applis` | l'outil « Audit des applis » ouvre l'audit des applis installées, qui montre son premier volet « Accès puissants » et sa ligne « OK : n · À corriger : n · Inconnu : n » ; aucun « Corriger › » n'est touché |
| `journal_securite` | l'outil « Journal de sécurité » ouvre le journal de sécurité, qui montre sa ligne sur les 90 jours gardés ; ni « Exporter » ni « Vider le journal » ne sont touchés |
| `mot_de_passe_divulgue` | l'outil « Mot de passe divulgué » ouvre la vérification des mots de passe divulgués, qui montre sa section « Vérifier un mot de passe » ; aucun bouton n'est touché, chaque vérification contactant Have I Been Pwned |
| `telephone_perdu` | l'outil « Téléphone perdu ou volé » ouvre son guide sur sa première partie, « Avant : préparer le téléphone », et sa première étape, « Un code de verrouillage » ; « Sur cette page » liste la dernière partie, « Après » |

Les boutons qui ouvrent un écran (lignes d'Options, options pour les
développeurs d'Android, « Corriger » et « Vérifier » des bilans, « Ouvrir … »
du guide Téléphone perdu ou volé) ne sont jamais touchés : les réglages
d'Android ou le navigateur quitteraient l'appli. « Autoriser
la localisation » non plus : il accorderait une permission ; ni le
« Vérifier » d'un serveur, qui le contacterait ; ni « 🔍 Scan »
d'Applications, qui chercherait les serveurs SSH du Wi-Fi. Eux, et la
lecture des pages par TalkBack, sortent en lignes `À LA MAIN :`, comme
l'export du Journal de sécurité, qui ouvrirait la feuille de partage,
« Vider le journal », qui l'effacerait, et les alertes de sécurité, qui
demandent de changer un réglage d'Android (débogage USB, tâche
quotidienne lancée par `adb`, premier lancement silencieux, toucher d'une
alerte, notifications refusées), comme le déverrouillage biométrique
refusé au démarrage, qui demande un doigt, et la vérification d'un mot de
passe divulgué (saisi, proposé à l'enregistrement, option décochée, APK
`-PnoHibp`), qui contacte un tiers. N'écrit rien d'autre que ce que l'appli
note elle-même : le journal de sécurité garde le balayage des ports et
l'audit que lisent les vérifications, et l'appli garde les réglages du
téléphone qu'elle compare au bilan suivant.

### `media_library` — Bibliothèque média : dossiers, albums, détail

Chaque vérification part de l'accueil et peut échouer seule :

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `ligne_options` | Options cherchée sur « musique » montre la ligne « Bibliothèque média », qui ouvre la page des dossiers : elle dit les limites d'Android (« Depuis Android 11… »), offre « Ajouter un dossier » et la case « Tous les médias du téléphone » |
| `raccourci` | la carte « Médias » de l'accueil ouvre la page des albums, qui se charge : son champ de recherche dès qu'un album est listé, sinon la phrase qui dit la bibliothèque vide |
| `album_telephone` | seulement quand « Tous les médias du téléphone » se lit cochée : deux WAV silencieux, « 2 - Deux » et « 10 - Dix », poussés dans un dossier à eux et signalés à l'index des médias d'Android, puis « Rebalayer » ; l'album de ce dossier, cherché par son nom (60 s au plus), montre « 2 - Deux » avant « 10 - Dix » et « Lire » actif |

La case se lit une fois la page des dossiers chargée (sa liste
`#media-roots-list` ou sa phrase vide `#media-roots-empty` affichée) :
avant, elle se montre décochée quel que soit l'état gardé.
`album_telephone` est ignorée quand la case est décochée, une ligne
`À LA MAIN :` demandant de l'activer une fois, à la main, ou quand la
lecture n'en donne pas l'état (un `uiautomator dump` ; la lecture DOM d'un
APK de débogage le donne), une ligne `À LA MAIN :` demandant de relancer
avec la lecture DOM ou de voir à la main si la case est cochée. Écrit : un
dossier `Music/UIA media <horodatage>/` de deux WAV silencieux, retiré à
la fin (`adb shell rm -rf` sur ce seul chemin, refusé pour tout autre),
puis signalé à l'index et rebalayé ; rien d'autre. N'accorde aucune
permission, ne choisit aucun dossier : le sélecteur de dossiers d'Android
ne s'ouvre jamais et aucun dialogue de permission n'est répondu. Rien ne
joue. Un retrait qui échoue laisse une ligne `À LA MAIN :` qui nomme le
dossier ; un retrait fait dont le rebalayage échoue en laisse une qui
demande seulement « Rebalayer ». Le chemin des dossiers choisis
(sélecteur, autorisation gardée au redémarrage, pochette, dossier renommé)
se vérifie à la main.

### `media_player` — Lecteur média : lecture, pause, reprise

Les vérifications se suivent : chacune est ignorée quand la précédente n'a
pas abouti.

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `lecture` | seulement quand « Tous les médias du téléphone » se lit cochée (comme `album_telephone`) : deux WAV silencieux de deux minutes, « 2 - Deux » et « 10 - Dix », poussés dans un dossier à eux, signalés à l'index des médias d'Android, puis « Rebalayer » ; l'album, cherché par son nom, joué par « Lire » : l'écran du lecteur s'ouvre, la session de l'appli se lit `PLAYING` dans `dumpsys media_session` (10 s au plus), sa notification se montre sur le canal `erplibre_media` de `dumpsys notification`, et, de retour sur la page de l'album, le mini-lecteur nomme « 2 - Deux » |
| `pause` | le bouton lecture/pause du mini-lecteur touché, la session se lit `PAUSED` et le bouton se nomme « Lire » |
| `reprise_relance` | l'appli arrêtée (`am force-stop`) puis relancée : à l'accueil, le mini-lecteur nomme « 2 - Deux », en pause, et la session ne se lit jamais `PLAYING` pendant 5 s (rien ne joue de lui-même) ; son ✕ touché, la barre disparaît |

La ligne `state=PlaybackState {…}` lue est écrite au journal : selon la
version d'Android, l'état s'y écrit `state=3` ou `state=PLAYING(3)`, et
les deux se lisent. Les fichiers durent deux minutes (environ 1,9 Mo
chacun), au lieu de la seconde des fichiers de `media_library` : plus
longs que la marge de fin de la reprise (5 s), une position gardée ne se
lit pas comme la fin de l'album, et l'album joue encore pendant `pause`
et `reprise_relance` ; un album d'une seconde finirait deux secondes après
« Lire », et le bouton du mini-lecteur le relancerait. Écrit : un dossier
`Music/UIA media <horodatage>/` de ces deux WAV, retiré à la fin comme
celui de `media_library`, et la dernière file du lecteur, qui remplace
celle qu'il gardait (ce qui jouait s'arrête), rangée par ✕ ;
la position gardée de l'album reste, attachée à ce dossier retiré, que
plus rien ne liste. À la fin, une barre encore affichée est rangée (une
file encore active le devient en arrêtant l'appli), chaque étape avec sa
ligne `À LA MAIN :` quand elle échoue. Ne joue que du silence, ne touche
pas au volume, n'accorde aucune permission, ne choisit aucun dossier.
Le reste du lecteur (ordre, suivant, aléatoire, répétition, écran
verrouillé, appels, casque, vidéo, image dans l'image) se vérifie à la
main.

### `media_nfc` — Tags média : générateur, intention forgée

Chaque vérification peut échouer seule.

| Vérification | Ce qui est prouvé |
|--------------|-------------------|
| `carte_qr` | seulement quand « Tous les médias du téléphone » se lit cochée (comme `album_telephone`) : deux WAV silencieux de deux minutes, comme ceux de `media_player`, « 2 - Deux » et « 10 - Dix », poussés dans un dossier à eux, signalés à l'index des médias d'Android, puis « Rebalayer » ; l'album, cherché par son nom, sa page ouverte, « Code QR » touché : le générateur QR s'ouvre sur un contenu média de cet album, « Afficher le QR code » le dessine, l'étiquette de la sortie se lit « Média · <nom de l'album> » (première piste : aucune piste nommée) et son image porte ce nom |
| `intention_forgee` | l'appli arrêtée (`am force-stop`), `MediaTagActivity` lancée par `am start` avec `NDEF_DISCOVERED` et aucun extra (ni tag, ni enregistrement) : l'activité démarre (`am start` ne dit aucune erreur), la session de l'appli ne se lit jamais `PLAYING` pendant 5 s, l'écran principal de l'appli ne prend pas le focus, et `logcat -s AndroidRuntime` ne montre aucune exception fatale de l'appli depuis l'intention ; l'appli est ensuite relancée |

Une intention sans tag est écartée par la garde de lancement de l'activité
avant que rien ne soit lu : elle ne peut rien jouer. Écrit : un dossier
`Music/UIA media <horodatage>/` de ces deux WAV (environ 1,9 Mo chacun),
retiré à la fin comme celui de `media_library` ; rien d'autre. L'arrêt de
l'appli arrête ce qui jouait. Ne joue rien, ne touche pas au volume,
n'écrit aucun tag (l'écriture NFC n'est jamais armée), n'imprime ni ne
partage rien, n'accorde aucune permission, ne choisit aucun dossier. Les
tags eux-mêmes (les six actions écrites et touchées, appli ouverte ou
fermée, écran verrouillé, album introuvable, reprise, chanson seule, QR lu
dans l'appli) se vérifient à la main.

### Ce que les tests ne touchent jamais

Supprimer, archiver, désinstaller, `pm clear`, « Réinitialiser
navigateur », « Retirer ntfy », quitter une conversation, le bouton
positif d'un dialogue inconnu, ni le dialogue d'exemption de batterie
d'Android. Seule exception à « Supprimer » : le modèle et la note que
`nfc_ui`, `nfc_card`, `note_share` et `data_map` viennent de créer sous un nom
`uia`/`UIA` unique, après avoir lu que le dialogue de confirmation est
bien le leur, le dossier `Music/UIA media <horodatage>/` que
`media_library`, `media_player` ou `media_nfc` vient de pousser, retiré par adb sur
ce seul chemin, et
les deux notes de `maps` : la sienne, `UIA trace …`, et celle que son
enregistrement depuis Cartes vient de nommer « Trajet … »,
supprimée seulement si une seule note porte ce nom, ainsi que sa zone
`UIA zone …`, sur une confirmation qui la nomme. Ni
verrouiller, ni effacer une carte, ni vider l'historique NFC. Un dialogue natif se
ferme par la touche retour (annuler), le choix d'app d'Android aussi
(jamais « Une seule fois » ni « Toujours »), le choix de partage d'Android
aussi (aucune cible touchée : rien ne quitte le téléphone), le panneau de synchro par
« Annuler », la vue web intégrée par sa croix. Sur le serveur, le PC ne supprime
rien ; il n'y écrit que pour `chat_push`, dont le pair écrit dans la
conversation, et pour `pull_visible`, la description de la tâche que ce
scénario vient de créer.

## Tests hors ligne des outils

```bash
python3 -m unittest discover -s mobile/erplibre_home_mobile/test-uiautomator/tests
```

Sans téléphone : analyse du XML, centre des bornes, recherche, échappement
pour `input text`, configuration, lecture du panneau de synchro et de
l'historique ; pour `chat_push`, l'analyse de `dumpsys notification`
(canal, texte, version écran verrouillé, boutons), des services et des
jobs, l'écran des options et le volet, la table niveau → délai, le
compte des non-lus, et le client JSON-RPC contre un faux serveur HTTP
local (connexion, cookie de session, erreurs, redirection refusée) ;
pour les scénarios NFC, leur enregistrement (`nfc_card` hors du lancement
par défaut), la clé `UIA_NFC_CARD`, le libellé des demandes, l'étape 0
qui attend Entrée (et échoue sans terminal ou sur une entrée fermée, avant
tout arrêt de l'app), le choix d'app d'Android reconnu en français et en
anglais et annulé par retour seulement, trois fois au plus, l'attente de
60 s par étape et l'annulation d'une écriture sans carte, et la lecture de
l'écran d'approche, de l'historique et des modèles ; pour `maps`, la
lecture d'une capture brute, le cadre dessiné, noir ou d'une seule couleur,
la géométrie du DOM citée par un cadre en échec, la demande de permission
fermée par retour, les sources et leur bouton « Utiliser », les traces,
leur note et leur ligne de partage, la section de la nouvelle zone
(permise, refusée, trop grande), les zones enregistrées et leurs parties,
la suppression qui n'accepte que sa propre confirmation et la zone
supprimée ou nommée `À LA MAIN :` quand le téléchargement échoue ; pour la sortie, la
langue (`UIA_LANG`), l'absence de toute paire « français / English » dans
les sources, le cadre des demandes, le décompte en terminal et en journal,
les statuts et le message d'un `uiautomator dump` refusé, et l'aller-retour
par l'accueil qui répond à une fenêtre illisible ; pour la lecture rapide,
la traduction du DOM en dump (rôles, classes, text et content-desc, bornes,
dialogue modal), l'écran d'approche reconstruit qui se lit comme sa fixture,
le relais `adb forward` unique et retiré, le repli sur uiautomator et la
comparaison de `--compare-dump` ; pour `qr_generate`, la sortie et son
résumé, les versions de la jauge, la feuille de partage touchée sans
défiler, la question du mot de passe Wi-Fi répondue par « Retirer » et
toute autre annulée, le choix de partage d'Android reconnu, fermé par un
seul retour et jamais touché, un aperçu qui garde le mot de passe refusé,
les lignes d'historique ; pour `note_share`, la feuille complète, les
formats lus dans le DOM et inconnus sans lui, le format remis, la note non
supprimée nommée ; pour `options`, la lecture des favoris (boutons de tri,
« Ranger » et de déplacement exclus), de la liste à ranger, de l'indication
sans favori, des récents, du mode de tri, des étoiles, des lignes montrées
et du message de recherche vide, l'ordre des noms sans casse ni accents, le
nombre de touchers du bouton de tri, les candidates hors des favoris, la
vérification du tri ignorée sur un téléphone « Réordonnable », même sans
favori, le mode et les épinglages remis après un échec, « Ranger » puis
« Terminé », et l'ordre des récents ; pour `data_map`, les huit actions du
guide, les compteurs par serveur et du téléphone lus hors de la barre de
navigation, l'état attendu tant que la page n'a pas lu ses tables, l'état refusé sans ses neuf
compteurs, le titre de la note tapable, les lignes du seul dialogue de
l'inspecteur et son absence citée avec l'écran ; pour `keep_awake`, le drapeau
`KEEP_SCREEN_ON` lu dans `dumpsys window windows` (noms ou hexadécimal, la
fenêtre de l'app seule, `pfl=` écarté), la case trouvée par son libellé
ou à défaut la première de la ligne, son état inconnu sans le DOM, et
l'attente de l'accord entre case et drapeau ; pour `nfc_read_actions`, la clé, l'ordre des étapes,
la lecture reconnue hors du champ caché, l'avertissement de secret
accepté seulement s'il ne nomme que le mot de passe Wi-Fi, les actions de
la lecture et le générateur rempli. Les fixtures de `tests/fixtures/`
sont **inventées**, ou tirées d'écrans qui ne montrent que des données de
test `UIA` (les applis du choix de partage y sont renommées) ; un dump des
données du téléphone n'y va jamais (il porte ses notes et ses serveurs).

## Limites

- **Vitesse** : un `uiautomator dump` prend 1 à 2 s et exige un écran
  immobile ; chaque attente relit l'écran. La lecture DOM (plus bas)
  ramène la plupart des lectures de l'app à quelques centièmes de seconde
  sur un APK de débogage. Un scénario dure de 30 s à quelques minutes.
- **Défilement** : pour toucher un élément, les outils font défiler la
  page jusqu'à ce qu'il soit au-dessus de la barre de navigation (ou du
  pied de l'assistant NFC) et à plus de 10 px sous le haut de la page ;
  les glissements partent et finissent dans la page, jamais sur une barre
  fixe. Sur l'écran des zones, ils passent dans la marge à côté de la
  carte : un glissement sur la carte la déplace au lieu de faire défiler
  la page. La WebView liste aussi les éléments hors de
  l'écran : un élément entièrement dessous se lit `[0,0][0,0]`, un
  élément entièrement dessus est écrasé sur le haut de la page. Un élément
  ainsi listé est cherché par glissements d'une demi-page vers lui, puis
  courts dès qu'il paraît (ou après un changement de sens), jusqu'à 40
  glissements, et la recherche s'arrête plus tôt quand deux glissements de
  suite ne changent plus l'écran (fin de la liste). Un élément absent du
  dump garde la borne courte de l'appelant (8 glissements courts par
  défaut) : la page peut encore le charger.
- **Lecture rapide** (`uia/domdump.py`) : sur un APK de débogage, l'écran
  de l'app se lit dans le DOM de sa page, en quelques centièmes de seconde,
  par une expression fixe qui ne fait que **lire**, sur **un** websocket
  DevTools et **un** `adb forward` gardés ouverts d'une lecture à l'autre
  (retirés à la fin du lancement). Active par défaut ; `UIA_FAST_DUMP=0`
  la coupe, une valeur non reconnue la laisse active en le disant. Sur un
  APK de release, sans DevTools, chaque lecture passe par uiautomator ;
  `--verbose` le dit une fois.
  Le DOM devient le même XML qu'un `uiautomator dump`, marqué
  `source="dom"` sur `<hierarchy>`, dans l'arbre natif d'un vrai dump de
  moins de 30 s, dont la WebView donne la place de la page à l'écran. Il
  ne répond que si la page est visible, immobile (ni défilement ni
  transition en cours, une demi-seconde au moins après le dernier
  toucher) et que la fenêtre de l'activité de l'app a le focus (`dumpsys
  window`, un dixième de seconde) : un dialogue natif, le choix
  d'app d'Android, le volet des notifications, une autre app ou l'écran
  verrouillé passent par uiautomator, comme toute lecture qui échoue ;
  trois échecs de suite de la lecture DOM elle-même la coupent pour le
  lancement. La capture d'un échec est **toujours** un vrai `uiautomator
  dump` ; la dernière lecture, si elle vient du DOM, n'est écrite que sous
  `_derniere_lecture.xml`. Différence connue : la lecture DOM expose
  l'état coché des cases que la WebView cache.
  Quand un écran se lit de travers,
  `python3 run.py --compare-dump --serial XYZ` lit l'écran actuel des deux
  façons, sans le toucher (pas même d'aller-retour par l'accueil pour une
  fenêtre illisible), affiche ce qui diffère pour les outils (nœud
  présent d'un seul côté, text, content-desc, id, classe, clickable,
  scrollable, bornes décalées de plus de 6 px) et écrit les deux dumps
  dans `out/`.
- **Écran illisible** : quand Android ne renvoie aucune fenêtre (`null
  root node` : écran verrouillé, en veille, ou fenêtre au premier plan
  inaccessible), l'erreur le dit en clair, puis cite la réponse brute
  d'Android.
- **Aller-retour par l'accueil** : l'app qu'une carte NFC ouvre depuis
  l'arrière-plan peut laisser sa fenêtre illisible (`null root node` à
  chaque essai). Quand les trois essais d'un dump le répondent,
  `Device.dump` fait **un** aller-retour : HOME, puis l'app rouverte par
  son icône (`monkey -p ca.erplibre.home -c
  android.intent.category.LAUNCHER 1`, qui ramène la même tâche et le même
  écran), et relit l'écran ; la ligne `🔄 fenêtre illisible (null root
  node) : aller-retour par l'accueil` le signale. Un seul aller-retour par
  lecture, et par étape de `nfc_card` ; s'il ne suffit pas, l'erreur
  expliquée reste. L'étape b ramène l'app à son accueil sans aller-retour
  (`Device.recoveries(0)`) : le sien reste aux lectures qui suivent la
  carte posée. `chat_push`, qui veut l'app en arrière-plan, et la
  capture d'un échec ne le font jamais (`Device.recover_unreadable`).
- **Accents** : `input text` ne tape que l'ASCII imprimable. Un `é` est
  refusé d'avance (`UnsupportedText`) plutôt que tapé de travers : les
  données de test restent ASCII. Un libellé accentué se **trouve** à l'écran
  sans problème.
- **Touches perdues** : ce que `input text` envoie pendant que le clavier
  s'ouvre se perd. `Device.type_checked` attend le clavier, relit le champ,
  l'efface et retape jusqu'à trois fois, puis échoue en nommant ce que le
  champ contient (seulement les longueurs pour un secret). Avant chaque
  reprise, le champ est retrouvé dans un nouveau dump et touché à la fin de
  son texte : l'app peut le redessiner à la première touche et lui faire
  perdre le focus. Un titre long passe sur plusieurs lignes, et `MOVE_END`
  ne va qu'à la fin de la ligne : l'effacement envoie CTRL+FIN
  (`input keycombination`, Android 12 et plus), autant d'effacements que de
  caractères lus et autant d'effacements vers l'avant, puis CTRL+A si le
  champ n'est pas vide. Le mot de passe n'est pas relu : Android masque son
  texte dans le dump.
- **Retour à l'accueil** : `run.py` ramène l'app à l'accueil avant chaque
  scénario, et chaque vérification y repart (`app.reset_to_home`). Le
  clavier est fermé d'abord : il couvre la barre du bas, et une touche
  visant « Accueil » tomberait dans le champ ouvert. Un écran sans la
  barre, ou qui ignore « Accueil », reçoit Retour (quatre fois au plus) ;
  l'écran de démarrage est attendu. Une demande de permission d'Android
  reçoit Retour, qui l'écarte sans la refuser : relancer l'app la
  ramènerait telle quelle. Rien ne ferme l'app ni n'efface ses données.
- **Nœuds de la WebView** : `aria-label` → content-desc, `id` HTML →
  resource-id, texte visible → text. Mais une case à cocher enveloppée dans
  son `<label>` n'expose ni son libellé ni son état (`checked="false"`
  toujours) : le panneau de synchro se lit par position et par ce que l'app
  affiche sous une case cochée (« Projet de la nouvelle tâche » sous Tâche).
  Certaines versions de la WebView système n'exposent l'état d'**aucune**
  case ni d'aucun bouton radio.
- **Outils de développement de la WebView** (`uia/webview.py`) : sur un
  APK de débogage, `checkbox_state` lit l'état d'une case dans le DOM.
  Il trouve la prise `webview_devtools_remote_<pid>` de l'app dans
  `/proc/net/unix`, la relaie par `adb forward tcp:0`, ouvre la page par
  websocket et évalue une expression fixe qui ne fait que **lire** ; le
  libellé cherché y entre comme chaîne JSON. Le relais est retiré à la
  fin. Un APK de production n'a pas cette prise : la réponse est alors
  « inconnu », comme avant.
  Un élément `role="listitem"` perd son `aria-label` (cartes de l'accueil :
  « NOTES », en majuscules par le CSS). Un dialogue `aria-modal` cache le
  reste de la page, barre de navigation comprise.
- **Écran partagé** : le test suppose être seul à toucher le téléphone.

---

## English

UI tests of the ERPLibre Home app driven from the PC over adb (`uiautomator
dump` or, on a debug APK, the page's DOM to read, `input tap/text/keyevent`
to act, `screencap` on failure),
Python standard library only, nothing installed on the phone.

- Run: `python3 run.py [scenario ...] [--serial S] [--list] [--verbose]`;
  exit code 0 = no failure, 1 = a check failed, 2 = could not start.
  `python3 run.py --compare-dump --serial S`, the check to run when a
  screen reads wrong, reads the current screen both
  ways (uiautomator, DOM) without touching it, prints what differs for the
  helpers and writes both dumps under `out/`; 0 = same, 1 = differences,
  2 = no DOM.
  Without names, every scenario but the semi-automatic ones (`nfc_card`,
  `nfc_read_actions`), which run only when named.
- Config: `private/mobile/uiautomator.env` (never committed), `KEY=VALUE`;
  environment variables win. `UIA_SYNC_SERVER` names the server URL to pick
  in the sync panel; the app must already be configured for it (the tests
  never type credentials). Without it, syncing checks are skipped.
  `UIA_LANG` (`fr` by default, `en`) sets the one language of every
  message: statuses `✅ [OK]` / `❌ [FAIL]` / `⏭ [SKIP]`, a `== Summary`.
- Scenarios: `migration_history` (read-only, sync migrations 2026102201 →
  2026102302 listed once each, app version printed), `create_and_sync`
  (new `uia-…` note sent as a task, must read "Synchronisé" and "Lié à
  #N"), `sync_stars` (the checklist ⭐ a phone alone can prove; the others
  printed as `MANUAL:`).
- `chat_push`: chat notifications with the app closed. A peer Odoo user
  posts over JSON-RPC from the PC; checks per level 1-5 (job 4823 and
  `ChatPushService` as the level wants, delivery time, level 3/4 forced
  with `adb shell cmd jobscheduler run -f ca.erplibre.home 4823`, silence
  at 5), the permanent service, the shade actions Reply / 👍 / Mark read /
  Mute asserted on the server, « Masqué quand verrouillé » through
  `dumpsys notification --noredact` (public version never holds the
  text), the summary of an account without ntfy (count matches
  `/mail/data`, nothing marked read). Keys: `UIA_CHAT_SERVER`,
  `UIA_CHAT_DB`, `UIA_SELF_LOGIN`/`UIA_SELF_PASSWORD`,
  `UIA_PEER_LOGIN`/`UIA_PEER_PASSWORD`, optional `UIA_CHAT_CHANNEL`,
  `UIA_CHAT_LABEL`, `UIA_ALLOW_HTTP`, `UIA_CHAT_WAIT_HOURLY`; a missing key skips. It writes peer messages, a
  reply, a reaction, a read and a mute; it removes the reaction, lifts
  the mute and restores the level and the lock-screen choice. Level 4
  runs first and posts its message at level 5: any level-3 run, or a
  rerun within the hour, records an ntfy poll and makes it skip. The
  screen is woken and a lock screen without code dismissed before each
  step that taps; with a PIN, keep the screen on while plugged in.
- `bench_setup`: run by ERPLibre's mobile test bench, skipped without
  `UIA_BENCH_SETUP=1`. Adds the application (`UIA_CHAT_SERVER`,
  `UIA_SELF_LOGIN`, `UIA_SELF_PASSWORD`, `UIA_CHAT_DB`) when missing,
  waiting up to 60 s for a touch on the biometric sensor; for an `http://`
  server ticks « Autoriser http » only after the ℹ dialog shows the app
  refusing http; asserts through ℹ that the app reaches the server; then,
  only if it does, opens the chat list so the bench becomes a chat
  account, finds its card by a name no other listed application may carry
  (else fails: several applications share the bench's name), types
  `UIA_NTFY_LINK` into that card, and fails if the link reached another
  account. When another account has no ntfy, « Appliquer aussi aux
  comptes sans ntfy » must read unticked before « Appliquer »; a box that
  exposes no state is read, unticked and read again in the DOM through
  the WebView DevTools (debug APK only); when DevTools does not answer
  either, the check fails before anything is applied, and the
  link is then pasted by hand with the box unticked. A check
  is skipped after an earlier failure. Other rows are never tapped.
- `nfc_ui` (phone only; an emulator has no NFC reader): Options holds
  « Cartes NFC » and no « Réglages NFC » entry, the tool's gear opens the
  settings; Écrire › Texte shows the gauge and the reach line; the point
  editor shows its three formats, OpenStreetMap chosen; arming shows the
  approach screen and Annuler closes it (keep cards away meanwhile); a
  `uia-nfc-…` template survives a stop and start of the app, then is
  deleted; with a read in the history, its « Ajouter à une note » picker
  is saved as a PNG under `out/`, then closed. Nothing goes to a server.
- `nfc_transfer_ui` (phone only, like `nfc_ui`; no NFC exchange is
  automated): Options searched for « transfert », the row « Transfert
  NFC » opens the hub with « Recevoir » and « Envoyer un fichier »;
  « Recevoir » shows the receive screen waiting for a sender, still
  waiting two seconds later (the text shows before receiving starts, and
  a failure that replaces it fails the check), and back leaves it (keep
  other phones away meanwhile); the hub's gear shows the settings at
  « 1 Mo » and « 50 Mo », read, never changed (skipped when this phone's
  setting is another choice or the dump does not give the select's
  value; Vitest pins the defaults themselves); « Envoyer un fichier »
  offers « Choisir une image ou une musique », whose document picker
  opens and is closed by back, pressed up to six times since the picker
  reopens its last folder and moves up one folder per press. With
  no NFC, NFC off or a `-PnoNfcTransfer` APK, the checks that need the
  hub's buttons are skipped with its note; Android 7 to 9's storage
  request is dismissed by back and the check skipped. The two-phone tries
  (sending, resume, refusal, code check, size limit, lock of either
  phone, busy, Wi-Fi Direct and its fallbacks with the reason both
  screens give for NFC, « Ouvrir » after a receive, the hub's history and
  its « Ajouter à la galerie ERPLibre », the `-PnoNfcTransfer` APK) are
  MANUAL lines.
  Writes nothing.
- `maps`: the Maps screens, the map read **drawn** on the screen's
  pixels (raw `screencap`, a 40 × 40 grid inside MapLibre's canvas, which
  both readers name « Map »): a frame missing or 0 px high, over 90 %
  dark or over 97 % one colour is no map; 45 s for the tiles. One colour
  neither dark nor near white (water, a wood), held 10 s, counts as a map
  and is logged as such; a track preview allows 99 %. Each
  built-in source (OpenStreetMap, OpenFreeMap) made active and drawn on
  Cartes and on Zones hors ligne (downloads refused for OpenStreetMap, an
  estimate for OpenFreeMap); a zone `UIA zone <stamp>` of OpenFreeMap,
  narrowed to one zoom past 4 parts, is created, each part downloaded (a
  tile in error, a missing style file or the zone error alert fails),
  then deleted whatever happened once its confirmation names it (a MANUAL
  line otherwise); a frame missing, collapsed or empty quotes the DOM
  sizes of the map view, its container and the canvas; the source form refuses an
  empty name and Annuler saves nothing; a recording from Cartes (a tap
  on Arrêter stops nothing, Pause, Reprendre, the lock swallowing a tap
  and back until its handle slides, Arrêter held, the new track listed);
  a track entry in a
  `UIA trace …` note, its preview drawn or « Aucun point enregistré. »
  (read in the DOM, debug APK), opening the map; that note's share sheet
  lists « 🗺️ name — km — time »; its track's ⋯ offers « Déplacer vers
  une autre note… » and no « Dans la note », the picker moves the track
  into the note of the recording from Cartes once the confirmation names
  both notes, and the track's ⋯ in the Cartes list then reads « Dans la
  note « … » » with that title; « Auto » chosen by the round profile
  button tilts the followed map to 60° (`data-pitch`, read in the DOM,
  debug APK; « Suivre la position » tapped only when the DOM reads follow
  off; skipped while the view draws no position, `data-position`), then
  the profile read first is put back; « Réglages de la carte » lists
  Marche, Vélo, Auto, one « Actif », and the true or magnetic north
  choice; « Aide sur les
  gestes » opens the guide « Gestes sur la carte » on card 1 of 7,
  « Suivant » shows card 2 « Recentrer », « Fermer » closes it
  (the guide that opens by itself on a first visit is closed by every
  opening of Cartes); the measures banner opens the full-screen
  dashboard (« Tableau de bord », « Vitesse »), Android back closes it,
  and a banner the check unfolded is folded again; « Réglages de la
  carte » › « Calibrer la boussole » shows its title and its accuracy
  line or « Ce téléphone n'a pas de boussole. », the level logged, never
  failed, and back returns to the settings. The 20 % of the
  frame's width along its right edge, where the round buttons stack, and
  the bottom 30 %, where the attribution and the measures banner lie, are
  never sampled. Both notes are deleted, the active source put back. What
  the heading does in the hand, at a standstill, in a car mount and when
  the screen sleeps prints as MANUAL lines, and so do the map's 2- and
  3-finger gestures (tilt, sideways drag, 2-finger zoom out, recenter),
  `adb shell input` injecting a single pointer, and the measures in real
  use (the dashboard in landscape on a car mount keeping the screen on,
  the figure 8 reaching « bonne », the speed while driving and 0 km/h at
  a red light, the compass stopping with the screen off on the
  calibration page), and what needs a server: a moved track's GPS track
  in Odoo, the sheet that says why a track waits. A recording running at the start is never touched;
  the position request of the Maps screen is dismissed by back (not a
  refusal from Android 11), the one a recording needs is never answered
  (the check skips).
- `nfc_card` (semi-automatic): runs only when named and with
  `UIA_NFC_CARD` on (1, true, yes, oui, vrai); a person holds a test card,
  which gets rewritten, never locked nor erased. Each request prints as a box,
  the instruction in capitals: 👉 🪪 to lay the card on the back of the
  phone, ✋ to take it off (a card is read again only once it left the
  field). (0) take it off, Enter; (a) write the text
  `UIA NFC <timestamp>` with « Ouvrir ERPLibre au toucher »: lay it until
  written and verified, take it off, Enter; (b) app brought to its own
  home screen (a card opens « Carte reçue » by itself only from there,
  the NFC settings or /nfc/…), then sent home, lay it again, « Carte
  reçue » shows the text, take it off (no Enter); on any other screen the
  card only brings the yellow notice « Contenu NFC reçu, non vérifié. »,
  which fails the step at once: nothing to tap, not even « Ouvrir », the
  test closes it (one left on the home screen is closed before HOME),
  failing that step (a)'s force-stop of the next run does; (c)
  « Nouvelle note » makes that note, which is opened, then deleted, with
  no card. A lay waits 60 s by polling the screen under a countdown,
  ended by ✅ or ❌; a missed touch fails the step naming what was
  expected, and a failure of (a) or (b) ends with « ✋ Retirez la carte
  du téléphone. ». The write wizard's sticky footer covers the content
  under it: tiles and boxes are scrolled above it, by swipes inside the
  page, before they are tapped. The approach screen is found by its
  heading (id `nfc-approach-title`), whatever it reads; the outcome is
  its heading (« Carte écrite et vérifiée »…), else, on an app built
  before those headings, its result line. Its buttons (« Terminé »,
  « Retour », « Réessayer », « Annuler ») may lie below the screen: they
  are swiped into view inside it before the tap, then the heading must
  leave the dump.
- `qr_generate`: Options › QR code › Générer. A text `UIA QR <stamp>`:
  the gauge's size and versions, « QR code prêt » with its summary, full
  screen opened and closed by ✕; « Partager » shows « Annuler », « En
  image QR », « En texte », and « Annuler » closes it; a Wi-Fi network
  `UIA-QR-<stamp>` with an invented password, « Partager » › « En texte »
  asks the password question naming it, « Retirer », then Android's share
  chooser is closed by back (its preview never holds the password); the
  history lists a « QR généré » row for each. The rows are kept; nothing
  is shared, printed or saved as a template.
- `note_share`: a note `UIA partage <stamp>` with one text entry; its
  share sheet lists every row, format, mode and action, and « Fermer »
  closes it; « Texte simple » chosen (and put back) when the DOM shows
  another format, « Partager » brings Android's chooser, closed by back;
  the note is then deleted (MANUAL line otherwise). The mode stays the
  phone's.
- `options`: the Options page in sections. « QR » keeps « QR code » and
  hides « Langue », « ecran » finds « Mise en veille » by a keyword,
  « zzuia » shows the no-match line, the field emptied brings the page
  back; a route row outside the favourites is pinned by its star, then
  unpinned (on a phone without favourites, the hint shows before and
  after); the starting mode is read on the sort button, there with or
  without favourites; two rows pinned, it goes to « Alphabétique »
  (favourites in order by name) and « Réordonnable » starts from that
  order, « Ranger » lists them so and « Terminé » brings the chips back;
  the starting mode is put back (skipped when it is « Réordonnable »:
  entering it rewrites the order by hand by name, the owner's rule; the
  drag is not checked); two route rows
  opened in turn show in Récents, the last first. Pins and mode are put
  back; two uses stay in the Options recents.
- `resources`: Options › System resources, read-only: the four families
  and thirteen sections listed, neither guide among them; « Tout
  ouvrir » unfolds every section (the seven that show a text right away
  show it), with every section open the « Énergie » then « Connectivité »
  buttons of « Sur cette page » bring their family heading wholly on
  screen without a swipe, and « Tout fermer » folds them all (the
  sections stay as the checks leave them); the Battery
  section, opened when folded, shows a « Niveau » row reading « N % »
  (0-100), or « Non disponible » (logged, passes); the USB port section,
  opened when folded, answers its « Courant et charge » card, whose
  « Charge » row reads a charge status (the charge, the current and the
  « Débogage USB » row logged, the developer options button never
  touched); the « Classement des
  applis » button of System opens the rankings screen with its three
  sections, and the PSS memory of each ERPLibre process reads « N Mo » or
  « Non disponible »; a missing usage access is logged and passes, never
  granted. Live sensor values, GNSS satellites, the rankings filling
  in on returning from the granted usage access setting, the USB port
  with a cable, a computer or an OTG device plugged in and what TalkBack
  reads after a « Sur cette page » button are MANUAL lines.
- `data_map`: Options › Synchronisation & Odoo › « Où sont mes
  données ? », read from one dump (the WebView lists the elements below
  the screen too), the state waited for until the page has read the
  phone's tables: the guide's eight action titles; either « Aucun
  serveur configuré… » and no server, or each server with three rows
  (« Notes », « Tâches », « Traces GPS ») of three counts, then
  « Seulement sur ce téléphone » with two; a note `UIA donnees <stamp>`,
  its options › ℹ show « Où est cette note ? » with « Seulement sur ce
  téléphone. » or a server's state, « Fermer » closes it; the note is then
  deleted (MANUAL line otherwise). Nothing is synced.
- `pull_visible`: like `create_and_sync`, a note `uia-pv-<stamp>` is sent
  as a task to `UIA_SYNC_SERVER` (`UIA_SYNC_PROJECT` honoured), its id
  read as « Lié à #N »; then the PC logs in over JSON-RPC and **replaces
  the task's description** with one paragraph: unlike `create_and_sync`
  and `sync_stars`, the PC writes a server record here. `bandeau_apres_pull`: in the
  open note, ⋯ › « Ramener depuis Odoo » ends on « Note mise à jour
  depuis … », and the banner « Mis à jour depuis Odoo : … » shows « Voir »,
  « Annuler » and its ✕ « Fermer » (read within its 10 s); `liste_sans_pastille`: the note
  is listed without the « Mis à jour » badge (skipped when nothing was
  pulled). Keys: `UIA_SYNC_SERVER`, `UIA_CHAT_DB`, `UIA_SELF_LOGIN`,
  `UIA_SELF_PASSWORD` (the phone's own account), optional
  `UIA_ALLOW_HTTP`; a missing key skips the scenario before the phone is
  touched. `UIA_CHAT_DB` is assumed to be the database of
  `UIA_SYNC_SERVER` and is not checked: another one makes the PC's login
  fail after the note and the task exist: `bandeau_apres_pull` FAILs
  rather than SKIPs.
  Writes a note and a task, both kept, and the task's description once;
  neither « Voir », « Annuler » nor ✕ is tapped, nothing is deleted.
- `hardware`: the hardware sections of Options › System resources, the
  two guides of Options › Security & device and Options › Flashlight:
  the Cameras and torch section, opened when folded, shows at least one
  camera card (« Caméra <id> · <facing> », ids logged) and either a
  camera's depth sensor row or the line saying no depth sensor is open
  to apps; the Chip, Memory, Battery and Display cards, in that order,
  each answer with their first row (waited for 15 s while « … »), the
  RAM types the chip supports logged when named; the Display section's
  Settings card answers its « Mise en veille » line (brightness, timeout,
  light and write access logged, nothing touched) and shows its
  brightness slider, disabled exactly while « Autoriser la
  modification » shows; the Sound section's Sound settings card answers
  its « Ne pas déranger » line (that line, the ringer mode, the music
  volume and the microphone box logged, nothing touched) and shows the
  music slider with its « N / M », disabled only under a fixed volume;
  its « Micros » card answers « Micros (N) » (the count and each card's
  place logged); with the microphone access already granted, the first
  microphone's « Tester » shows the level meter and « Arrêter le test »
  stops it (skipped without the access, so nothing asks for it); the
  Buttons section's « Boutons du téléphone » card answers its « Touches
  détectées » line (that line and the test's tiles logged); the button
  test, started, lights the Volume + and Volume − tiles for the keys
  sent by adb, up then down so that the volume ends where it began
  (down first when a stream sits at its maximum and none at 0; a volume
  that moved is logged), and stops; the Options row
  « Guide de
  réparation » opens the repair guide (title, phone card, diagnosis
  section; the iFixit button's kind logged); its « Agrandir le texte »
  turns into « Diminuer le texte » when tapped and back on the second
  tap; its vibrator « Vérifier › » opens Ressources with the « Vibreur »
  card title wholly on screen, with no swipe; the row « Installer un
  système libre » opens the free system guide, whose bootloader line
  reads one of six states (logged, with the OEM unlock line); the
  Flashlight page reads one of its four states (logged). The torch
  switch, its slider, the brightness and volume sliders, the ringer
  mode, the microphone box, « Aperçu », the vibrator's « Tester »,
  « Relire », links, « Copier » and the developer options button are
  never touched; switching the torch, previews, the vibrator, volumes,
  the ringer mode, the microphone mute, what needs a voice, a finger or
  a hand on a button, plugged earphones, links, the settings and the
  comparison with the maker's sheets are MANUAL lines.
- `speaker_test`: the « Test des haut-parleurs » card of Options › System
  resources › Sound and microphones, the section opened when folded: its
  title, the reminder to turn the volume down and the « Gauche »,
  « Droite », « Les deux », « Balayage 100 Hz → 10 kHz » and « Boucle
  micro » buttons show; the buttons seen and whether « Écouteur d'appel »
  shows (it depends on the phone) are logged, never required. No button
  is touched: a test would play a sound, the loop would ask for the
  microphone and record. Each sound heard on its side, the earpiece heard
  only at the ear, the loop asking once and replaying 3 s, and TalkBack
  reading each step are MANUAL lines. Writes nothing.
- `screen_test`: the « Test de l'écran » card of Options › System
  resources › Display, the section opened when folded. « Pixels morts »
  opens the full screen on colour 1 of 5 (black), a touch in the middle
  goes to colour 2 (white), and back gives the card back, reading
  « Arrêté à la couleur 2 sur 5. »; « Grille tactile » shows its step and
  back leaves every cell untouched in the card's result; « Multi-touch »
  shows its step and back leaves « Jusqu'à 0 doigts à la fois. ». Each
  check presses back in its own `finally` while a step is still read, so
  none leaves the screen covered. Dead pixels on each colour, the grid
  coloured with a finger, ten fingers counted, OLED ghosts, the bars back
  after back, TalkBack, the edges in gesture navigation and the top row
  under a notch are MANUAL lines. Writes nothing.
- `charger_test`: the « Testeur de chargeur et de câble » card of Options
  › System resources › USB port, the section opened when folded.
  « Mesurer 30 s » runs one measure, and the card, read without swiping
  for 45 s at most, ends on a verdict (« Lent », « Correct » or
  « Rapide ») with its mean « N mA », or on an unknown's line; « Branchez
  un chargeur, puis mesurez. » (a phone on wireless adb) and every other
  unknown are logged and pass. « Enregistrer » is never tapped. Two
  cables compared by name, a wall charger faster than a computer port and
  a phone without a current reading saying « Inconnue » are MANUAL lines.
  Writes nothing.
- `hardware_report`: « Rapport matériel › » at the top of Options ›
  System resources opens the report page, whose text preview holds
  « == Système == » and « == Réseaux == », with no text read as a MAC
  address and « Partager » shown; « JSON » turns the preview into the
  JSON, holding `"format": "erplibre-hardware-report"`. « Partager » is
  never tapped: the share sheet would leave the app. The sheet offering
  both files, a mail app attaching them without a Wi-Fi or Bluetooth
  name, and TalkBack reading the preview are MANUAL lines. Writes nothing.
- `keep_awake`: Options, the search « ecran », the row « Mise en
  veille » opened. The box and `KEEP_SCREEN_ON` on the app's window
  (`dumpsys window windows`) agree on opening and after each of six
  touches, within 2 s; back home, the row opened again shows the state
  the last touch left, and the flag agrees. The box's state needs the
  DOM read (debug APK): both checks skip without it. Six touches bring
  the box back to its starting state.
- `home_custom`: Options, the search « accueil », the row
  « Personnaliser l'accueil ». The page lists the eight shortcuts with
  their switches; the « Nouvelle » switch touched, the home page shows
  the switched-on shortcuts in the page's order, then touched back;
  « Descendre » of the first shortcut swaps it with the second on the
  home page too, « Monter » brings it back. « Ajouter un raccourci », the
  kind « Page d'Options », the search « langue », the target « Langue »:
  the home page shows its card after the other own shortcuts, then its
  « Retirer » button removes it (skipped when the home page already holds
  it). The switch of the card « Appareil et sécurité » touched, the home
  page shows the information cards switched on, in their fixed order,
  then touched back. « Notes » chosen as the page at start (« Accueil »
  when « Notes » is already chosen), the app stopped and started again
  opens on it; the page read first is chosen again. The switch and radio
  states need the DOM read (debug APK): the changing checks skip without
  it. The layout is put back as found, or a MANUAL line says so.
- `graphic`: Options searched for « Apparence », the section unfolded:
  the eight themes and the six fonts are offered, each reading font with
  the readers it serves; the theme and font checked (accessibility, else a
  debug APK's DOM) are kept; « Sépia », « Clair contraste élevé »,
  « Noir OLED » and « Bleu nuit », then the three reading fonts, touched
  in turn read checked, each screen saved as a PNG; the starting theme
  and font are put back in a `finally` and read checked again.
  The seven accents show without a touch; a hue touched reads checked,
  and a theme of the other family, then the starting theme, read it
  checked, each screen saved: switching theme keeps the accent. « Choisir
  une couleur personnalisée » opens the wheel, an invented colour typed in
  its hex field and applied reads « Personnalisée » checked; the starting
  custom colour (read in that field) and accent are put back. Without a
  readable start the switching checks are skipped. Writes the
  `color_theme`, `font_family`, `accent_color` and `accent_custom`
  preferences, left as found, but for a phone that had no custom colour:
  the invented one stays offered, not chosen, as the log says.
- `security`: Options › Security, read-only: the row opens the page,
  which shows its « Par où commencer » card and the « Bonnes pratiques »
  tool; « Lire les bonnes pratiques › » opens the guide on its title and
  first topic, and its « Sur cette page » lists the last one; « Agrandir
  le texte » turns into « Diminuer le texte » when tapped and back on the
  second tap; « Voir le bilan › » opens the device check, which shows its
  score line, its first finding and a status word; the « Réseau Wi-Fi
  courant » tool opens the network check, which shows the same; the
  « Serveurs Odoo et TLS » tool opens the server check, which shows a
  « Vérifier › » per server or says no server is set up; the « Sécurité
  de l'appli ERPLibre » tool opens the app check, which shows its score
  line, its first finding and a status word; the « Ports du téléphone »
  tool opens the phone port scan, whose « Balayer les ports » scans the
  phone's own TCP ports, contacting nothing outside the phone, until the
  page says « Balayage terminé » and shows the line that ERPLibre opens no
  port and a status word (on Android 13 and later, the notification
  permission request of the first scan is dismissed with back, which
  refuses nothing); the « Réseau local » tool opens the local network
  scan, which shows its two modes, neither touched, so nothing contacts
  the network; the Options row « Permissions » opens on its switch « Voir
  toutes les applis installées », never touched; the « Audit des applis »
  tool opens the app audit, which shows its first section « Accès
  puissants » and its score line; the « Journal de sécurité » tool opens
  the security log, which shows its line on the 90 days kept, neither
  « Exporter » nor « Vider le journal » touched; the « Mot de passe
  divulgué » tool opens the leaked password check, which shows its
  section « Vérifier un mot de passe », no button touched, as each check
  contacts Have I Been Pwned; the « Téléphone perdu ou volé » tool opens its
  guide on its first phase and step, and its « Sur cette page » lists the
  last phase. The buttons that open a screen or
  the browser (the guides', a finding's « Corriger » or « Vérifier »),
  « Autoriser la localisation », a server's « Vérifier », which would
  contact it, and the « 🔍 Scan » of Applications, which would look for
  the Wi-Fi's SSH servers, are never touched; they and the reading by
  TalkBack are MANUAL lines, as are the security alerts, which need a
  setting of Android changed (USB debugging, the daily job run by `adb`,
  the silent first launch, the tap of an alert, notifications refused),
  and the biometric unlock refused at start, which needs a finger, and
  the leaked password checks (typed, offered at save, option off, a
  `-PnoHibp` APK), which contact a third party. Writes nothing but what the app logs itself: the security log keeps
  the port scan and the audit the checks read, and the app keeps the
  phone's settings it compares at the next check.
- `media_library`: Options searched for « musique », the row
  « Bibliothèque média » opens the folders page, which says Android's
  limits and offers « Ajouter un dossier » and « Tous les médias du
  téléphone »; the home card « Médias » opens the albums page; when the
  phone source reads on, two silent WAV files pushed into
  `Music/UIA media <stamp>/` make an album that lists « 2 - Deux » before
  « 10 - Dix » with « Lire » enabled, then the folder is removed (else
  skipped, with a MANUAL line: turn the source on when the box reads
  unticked, use the DOM read or look by hand when the dump gives the box
  no state). The box is read once the folders page has loaded its roots.
  Grants no permission, picks no folder, plays nothing.
- `media_player`: when the phone source reads on, two silent WAV files of
  two minutes pushed into `Music/UIA media <stamp>/`, their album played
  by « Lire »: the player screen opens, `dumpsys media_session` reads the
  app's session PLAYING and `dumpsys notification` its notification on
  `erplibre_media`, the mini-player names « 2 - Deux »; its toggle pauses
  (PAUSED, « Lire »); after `am force-stop` and a relaunch the bar comes
  back paused on « 2 - Deux » and nothing plays for 5 s; its ✕ puts it
  away, then the folder is removed. Plays only silence, never touches the
  volume, grants no permission.
- `media_nfc`: when the phone source reads on, an album of two silent WAV
  files of two minutes, its page's « Code QR » opens the QR generator, whose output reads
  « Média · <album> » and names its image so; then, app stopped,
  `MediaTagActivity` started by an `am start` carrying no tag must start,
  play nothing for 5 s, open no app screen and crash nothing; the folder
  is removed. Plays nothing, never touches the volume, writes no tag.
- `nfc_read_actions` (semi-automatic, `UIA_NFC_CARD`, nfc_card's prompts
  and waits): writes a Wi-Fi network `UIA-NFC-<stamp>` with an invented
  password on a test card (the secret warning accepted only when it names
  the Wi-Fi password alone), reads it back in the tool's « Lire » tab,
  then, card off: the read offers « Partager… » and « Générer un QR » but
  not « Sur une carte NFC » on the NFC screen; « Partager… » › « En
  texte » › « Retirer », Android's chooser closed by back; « Générer un
  QR » opens the QR generator holding the network, whose output offers
  « Sur une carte NFC » (not tapped). Never locks nor erases the card.
- Android's share chooser is always closed by back: no target is ever
  tapped.
- Under each check that sent the phone at least one command, a line
  tells where its time went: the adb commands by kind (DOM reads,
  uiautomator reads, taps, swipes, text inputs, keys, launches, other),
  count and seconds, then the waits (pauses, the toolkit's own work), then
  the wait for the person (Enter, card), whose reads are not counted
  against the phone. A DOM read given up (page moving, failure) adds its
  seconds and no read, hence « 0 DOM reads »; the uiautomator read that
  replaces it counts. A failure's capture is left out.
- Android's app chooser, in `nfc_card`, is looked for at every screen
  read of steps a, b and c (`android.watch_chooser`) and cancelled by
  back, never answered; every tap follows a read.
- Failures save a screenshot and the dump under `out/` (gitignored). The
  passwords and `UIA_NTFY_LINK` (and its token) read `***` in every
  verbose line, error, summary and dump; a check that types a secret, or
  whose screen shows one, saves the dump only, since a PNG cannot be masked.
- Offline helper tests: `python3 -m unittest discover -s tests`.
- A window left unreadable (`null root node` on every try, as after a
  card opens the app from the background) gets one round trip per dump:
  HOME, then the app reopened from its launcher icon, which brings back
  the same task and screen, logged as `🔄 unreadable window (null root
  node): round trip by the home screen`. One per `nfc_card` step, kept in
  step (b) for the reads once the card is laid: its reset to the home
  screen makes none (`Device.recoveries(0)`); never in `chat_push` nor in
  a failure's capture.
- Fast reads (`uia/domdump.py`): on a debug APK, the screen is read from
  the page's DOM (a few hundredths of a second, a fixed read-only
  expression, one DevTools websocket and one `adb forward` kept open,
  removed at the end), turned into the XML `uiautomator dump` would give
  (marked `source="dom"`), inside the native tree of a real dump under
  30 s old. On by default: `UIA_FAST_DUMP=0` (or false, no, non, faux,
  off) turns it off; an unrecognised value leaves it on and says so. On a
  release APK, without DevTools, every read goes through uiautomator,
  which `--verbose` says once. Only while the page is visible, still (no scroll nor transition
  under way, half a second at least after the latest touch) and its
  the app's activity window focused (`dumpsys window`, a tenth of a
  second): a native dialog, Android's app chooser, the shade,
  another app or the lock screen go through uiautomator, as does any
  failed read; three failures in a row of the DOM read itself turn it off
  for the run. A failure's capture is always a real dump; a last read
  built from the DOM is written under `_derniere_lecture.xml` only.
- Scrolling: before a tap, the helpers swipe the page until the element
  is above the navigation bar (or the NFC wizard's footer) and more than
  10 px below the page's top; swipes start and end inside the page, never
  on a fixed bar. On the zones screen they run in the margin beside the
  map: a swipe on the map pans it instead of scrolling the page. The WebView
  lists off-screen elements too: wholly below reads `[0,0][0,0]`, wholly
  above is collapsed onto the page's top. Such an element is swiped
  toward by half a page at a time, then by short swipes once it shows
  (or after a change of direction), 40 swipes at most, and the search
  stops sooner when two swipes in a row leave the screen unchanged (end
  of the list). An element absent from the dump keeps the caller's short
  bound (8 short swipes by default): the page may still be loading it.
- Limits: 1–2 s per uiautomator screen read; `input text` types printable ASCII only;
  WebView checkboxes expose no label nor state, so the sync panel is read by
  position and by what the app shows under a ticked box (some System
  WebView versions expose no checked state at all; on a debug APK,
  `uia/webview.py` reads a checkbox from the DOM through DevTools, with a
  fixed read-only expression, and removes its adb forward); nobody may touch
  the phone during a run; a PIN lock must be removed by hand.
