# Tests UI par uiautomator (depuis le PC)

Tests de l'app ERPLibre Home pilotés **depuis le PC** par `adb` : le PC lit
l'écran avec `uiautomator dump`, touche avec `input tap`, tape avec
`input text`, capture avec `screencap`. Python 3.11 ou plus, **bibliothèque
standard seulement** : rien à installer par pip, rien à installer sur le
téléphone.

```bash
cd mobile/erplibre_home_mobile/test-uiautomator
python3 run.py --list                        # les scénarios
python3 run.py migration_history             # un scénario
python3 run.py                               # tous, dans l'ordre
python3 run.py create_and_sync --serial XYZ  # plusieurs téléphones branchés
python3 run.py sync_stars --verbose          # affiche chaque commande adb
```

Tout ce que `run.py` et les scénarios écrivent est dans **une seule
langue**, le français par défaut, l'anglais avec `UIA_LANG=en`. Chaque
vérification se lit `✅ [OK]`, `❌ [ÉCHEC]` ou `⏭ [IGNORÉ]` (`[FAIL]`,
`[SKIP]` en anglais), sous un résumé `== Résumé` (`== Summary`). Les
textes que les scénarios cherchent à l'écran sont ceux de l'app : ils ne
changent pas avec `UIA_LANG`.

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
- Pour `create_and_sync` et `sync_stars` : l'app connaît déjà le serveur.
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

Une clé obligatoire absente rend chaque vérification **ignorée** en la
nommant. Les mots de passe ne servent qu'aux connexions du PC ; ils ne
sont jamais affichés.

## Les scénarios

### `migration_history` — lecture seule

Options › 🗃️ Historique migrations : les migrations de synchro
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

### Ce que les tests ne touchent jamais

Supprimer, archiver, désinstaller, `pm clear`, « Réinitialiser
navigateur », « Retirer ntfy », quitter une conversation, le bouton
positif d'un dialogue inconnu, ni le dialogue d'exemption de batterie
d'Android. Un dialogue natif se
ferme par la touche retour (annuler), le panneau de synchro par
« Annuler », la vue web intégrée par sa croix.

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
pour la sortie, la langue (`UIA_LANG`), l'absence de toute paire
« français / English » dans les sources, le cadre des demandes, les
statuts et le message d'un `uiautomator dump` refusé. Les fixtures de `tests/fixtures/` sont **inventées** ; un dump
réel n'y va jamais (il porte les notes et les serveurs du téléphone).

## Limites

- **Vitesse** : un `uiautomator dump` prend 1 à 2 s et exige un écran
  immobile ; chaque attente relit l'écran. Un scénario dure de 30 s à
  quelques minutes.
- **Écran illisible** : quand Android ne renvoie aucune fenêtre (`null
  root node` : écran verrouillé, en veille, ou fenêtre au premier plan
  inaccessible), l'erreur le dit en clair, puis cite la réponse brute
  d'Android.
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
  l'écran de démarrage est attendu. Rien ne ferme l'app ni n'efface ses
  données.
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
dump` to read, `input tap/text/keyevent` to act, `screencap` on failure),
Python standard library only, nothing installed on the phone.

- Run: `python3 run.py [scenario ...] [--serial S] [--list] [--verbose]`;
  exit code 0 = no failure, 1 = a check failed, 2 = could not start.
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
- Failures save a screenshot and the dump under `out/` (gitignored). The
  passwords and `UIA_NTFY_LINK` (and its token) read `***` in every
  verbose line, error, summary and dump; a check that types a secret, or
  whose screen shows one, saves the dump only, since a PNG cannot be masked.
- Offline helper tests: `python3 -m unittest discover -s tests`.
- Limits: 1–2 s per screen read; `input text` types printable ASCII only;
  WebView checkboxes expose no label nor state, so the sync panel is read by
  position and by what the app shows under a ticked box (some System
  WebView versions expose no checked state at all; on a debug APK,
  `uia/webview.py` reads a checkbox from the DOM through DevTools, with a
  fixed read-only expression, and removes its adb forward); nobody may touch
  the phone during a run; a PIN lock must be removed by hand.
