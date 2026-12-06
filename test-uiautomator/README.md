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

Code de sortie : `0` rien n'a échoué (une vérification ignorée n'échoue
pas), `1` au moins un échec, `2` le lancement est impossible (scénario
inconnu, aucun téléphone, écran verrouillé).

À chaque échec, une capture d'écran (`.png`) et le dump (`.xml`) vont dans
`out/` (ignoré par git : ils contiennent les données réelles du téléphone).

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
```

Sans `UIA_SYNC_SERVER`, les vérifications qui synchronisent sont
**ignorées** avec un message qui le dit ; `migration_history` tourne
toujours.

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

Imprimé en `MANUAL: …` à chaque lancement, car impossible sans installer un
APK, sans second serveur ni sans regarder ou modifier le serveur : ⭐2
(données intactes après `adb install -r`), les comptes `note_links` de
l'entrée 2026102201, le côté Odoo des ⭐3, 4 et 6, ⭐5 (deux serveurs), ⭐7
(conflit), ⭐8 (photo, audio, vidéo joints).

### Ce que les tests ne touchent jamais

Supprimer, archiver, désinstaller, `pm clear`, « Réinitialiser
navigateur », le bouton positif d'un dialogue inconnu. Un dialogue natif se
ferme par la touche retour (annuler), le panneau de synchro par
« Annuler », la vue web intégrée par sa croix.

## Tests hors ligne des outils

```bash
python3 -m unittest discover -s mobile/erplibre_home_mobile/test-uiautomator/tests
```

Sans téléphone : analyse du XML, centre des bornes, recherche, échappement
pour `input text`, configuration, lecture du panneau de synchro et de
l'historique. Les fixtures de `tests/fixtures/` sont **inventées** ; un dump
réel n'y va jamais (il porte les notes et les serveurs du téléphone).

## Limites

- **Vitesse** : un `uiautomator dump` prend 1 à 2 s et exige un écran
  immobile ; chaque attente relit l'écran. Un scénario dure de 30 s à
  quelques minutes.
- **Accents** : `input text` ne tape que l'ASCII imprimable. Un `é` est
  refusé d'avance (`UnsupportedText`) plutôt que tapé de travers : les
  données de test restent ASCII. Un libellé accentué se **trouve** à l'écran
  sans problème.
- **Nœuds de la WebView** : `aria-label` → content-desc, `id` HTML →
  resource-id, texte visible → text. Mais une case à cocher enveloppée dans
  son `<label>` n'expose ni son libellé ni son état (`checked="false"`
  toujours) : le panneau de synchro se lit par position et par ce que l'app
  affiche sous une case cochée (« Projet de la nouvelle tâche » sous Tâche).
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
- Scenarios: `migration_history` (read-only, sync migrations 2026102201 →
  2026102302 listed once each, app version printed), `create_and_sync`
  (new `uia-…` note sent as a task, must read "Synchronisé" and "Lié à
  #N"), `sync_stars` (the checklist ⭐ a phone alone can prove; the others
  printed as `MANUAL:`).
- Failures save a screenshot and the dump under `out/` (gitignored).
- Offline helper tests: `python3 -m unittest discover -s tests`.
- Limits: 1–2 s per screen read; `input text` types printable ASCII only;
  WebView checkboxes expose no label nor state, so the sync panel is read by
  position and by what the app shows under a ticked box; nobody may touch
  the phone during a run; a PIN lock must be removed by hand.
