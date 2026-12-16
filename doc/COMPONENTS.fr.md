
# Composants

## Hiérarchie

```
RootComponent
├── ContentComponent          ← outlet du router (composant actif selon la route)
├── NavbarComponent           ← barre de navigation inférieure
├── StatusSpinner             ← overlay chargement/sauvegarde
├── IntentComponent           ← réception des intents Android (partage)
└── VideoCameraComponent      ← capture vidéo plein écran
```

## Composants par route

### HomeComponent — `/`

Écran d'accueil avec tableau de bord.

**Disposition :**
- **Barre de statistiques** — compte de notes actives, d'apps Odoo, de serveurs SSH. Si des déploiements sont en cours, un point animé (`home-stats__deploy-dot`) et leur nombre sont ajoutés.
- **Grille 2×2 d'actions** — Notes, Nouvelle note, Serveurs, Odoo. Chaque bouton porte un badge avec le compte de l'entité correspondante.
- **Bande de notes rapides** — jusqu'à 4 notes non archivées, triées par priorité 1 en tête puis chronologie inverse. Chaque bouton porte une bordure gauche colorée selon la priorité : rouge (1), jaune (2), bleu (3), gris (4).

Les statistiques et les notes rapides sont chargées au montage via `NoteService`, `AppService` et `ServerService`.

---

### ApplicationsComponent — `/applications`
Liste et gestion des connexions aux instances Odoo.

Sous-composants :
- **ApplicationsItemComponent** — carte individuelle d'une application
- **ApplicationsAddComponent** — formulaire d'ajout (`/applications/add`)
- **ApplicationsEditComponent** — formulaire d'édition (`/applications/edit/:url/:username`)

Fonctionnalités notables :
- **Auto-login Odoo** — injection de JavaScript dans la WebView pour remplir automatiquement les champs du formulaire de connexion Odoo (détection XPath, protection anti-boucle), seulement sur une page de l'origine du serveur configuré ; sur mobile, il s'exécute par `executeScript` après chaque chargement de page, et le mot de passe n'atteint jamais le `preShowScript` que le plugin journalise (`openOdooPageInApp`, partagé avec « Ouvrir dans l'app ») ; la fenêtre de bureau s'ouvre sans lui
- **Autocomplétion de la base de données** — le champ `database` se pré-remplit depuis `/web/database/list` dès qu'une URL valide est saisie
- **Détection de version Odoo** — la version du serveur est récupérée via `/web/webclient/version_info` et affichée sur la carte
- **Explorateur de modèles Odoo** — bouton info par application qui charge lazily la liste des modèles installés, leurs champs et le nombre d'enregistrements via `SyncService.getOdooExplorer()` et `getOdooModelInfo()`
- **Mode développeur** — accès à des informations techniques avancées (version détaillée, logs)

---

### NoteListComponent — `/notes` et `/notes/edit/:id`
Interface de gestion de la liste des notes.

Fonctionnalités :
- Séparation notes épinglées / non épinglées
- Glisser-déposer pour réordonner (via `sortablejs`)
- Filtrage des notes archivées
- Mode édition pour actions groupées
- **Badge de synchronisation cloud** — la carte d'une note liée affiche un nuage à la couleur du texte du thème, d'après `DatabaseService.getNoteSyncCounts()` sur les serveurs vivants : ✓ pour un serveur synchronisé, le nombre pour deux ou plus, ↑ tant qu'un serveur attend un envoi, et en rouge ! avec le nombre d'erreurs quand un serveur est en erreur (un conflit compte comme une erreur) ; une note sans lien n'a pas de nuage. Son texte lu nomme chaque compte (« Synchronisée avec 2 serveurs »), et un toucher ouvre « Synchro de cette note » sans ouvrir la note

Sous-composants :
- **NoteListItemComponent** — carte individuelle d'une note avec badge de synchro

---

### NoteComponent — `/note/:id`
Éditeur complet d'une note.

Sous-composants :

| Composant | Rôle |
|-----------|------|
| `NoteTopControlsComponent` | Titre, tags, archivage, épinglage, état "done" |
| `NoteContentComponent` | Affichage/édition des entrées de la note |
| `NoteBottomControlsComponent` | Boutons d'ajout d'entrée (texte, photo, vidéo, audio, localisation, date) |
| `TagManagerComponent` | Gestion des tags (overlay) |
| `DatePickerComponent` | Sélecteur de date (overlay) |
| `NoteEntryTextComponent` | Entrée texte |
| `NoteEntryPhotoComponent` | Entrée photo |
| `NoteEntryVideoComponent` | Entrée vidéo (lecture, recapture, transcription) |
| `NoteEntryAudioComponent` | Entrée audio |
| `NoteEntryGeolocationComponent` | Entrée GPS (lat/lon/timestamp) |
| `NoteEntryDateComponent` | Entrée date |

Fonctionnalités notables :
- **Bouton de synchro multi-serveurs** — appui long sur le bouton de sync pour choisir les serveurs cibles parmi les applications configurées ; le choix est persisté dans `selected_sync_config_ids`
- **Ouvrir dans l'app** — bouton "Ouvrir dans app" qui lance la WebView avec auto-login et navigue directement vers la tâche Odoo correspondante

#### Transcription (bouton "T")

`NoteEntryAudioComponent` et `NoteEntryVideoComponent` affichent un bouton **T** lorsque la transcription Whisper est activée et qu'un fichier est présent.

- Pendant la transcription, le bouton affiche la progression (`0%`→`100%`, ou `…` si encore à 0).
- L'état de transcription est maintenu au niveau du service (`TranscriptionService`) : si l'utilisateur navigue et revient, le composant se reconnecte à la transcription en cours via `subscribeTranscriptionProgress` / `subscribeTranscription`.
- Un bouton `↗` apparaît pendant ou après la transcription pour naviguer vers **Options › Processus**.
- Pour les entrées vidéo, le chemin Capacitor WebView (`https://localhost/_capacitor_file_/…`) est converti en chemin absolu natif par `toNativePath()` avant d'être passé au plugin Java.

---

### IntentComponent — `/intent/:type`
Gestion du contenu partagé depuis d'autres applications Android.

Sous-composants selon le type d'intent :
- **IntentHandlerTextComponent** — texte partagé
- **IntentHandlerImageComponent** — image partagée
- **IntentHandlerVideoComponent** — vidéo partagée

Permet de créer une nouvelle note ou d'ajouter le contenu à une note existante.

---

### ServersComponent — `/servers`

Liste et gestion des serveurs SSH.

Sous-composants :
- **ServersAddComponent** — formulaire d'ajout (`/servers/add`)
- **ServersEditComponent** — formulaire d'édition (`/servers/edit/:host/:username`)
- **ServersItemComponent** — carte individuelle d'un serveur avec badge de déploiement

---

### ServersSettingsComponent — `/servers/:host/:username`

Page de détail d'un serveur. Affiche les workspaces découverts et offre un accès aux sous-pages.

Fonctionnalités :
- **Lancement du déploiement** — démarre un déploiement ERPLibre via SSH
- **Gestion des workspaces** — liste et suppression des workspaces persistés
- **Navigation** vers le terminal SSH et le moniteur de ressources
- **Badge de déploiement en cours** — indicateur visuel si un déploiement est actif

---

### ServersWorkspaceComponent — `/servers/:host/:username/workspace/:path`

Terminal SSH intégré et logs de déploiement pour un workspace donné.

Fonctionnalités :
- **Terminal SSH interactif** — envoi de commandes via `SshPlugin`
- **Logs de déploiement** — affichage des étapes avec statut coloré et durée
- **Reprise de déploiement** — bouton pour relancer depuis l'étape en échec
- **Auto-scroll** — suivi automatique des dernières lignes, désactivable manuellement
- **Navigation haut/bas** — raccourcis pour atteindre le début/fin des logs
- **Breadcrumbs** — fil d'Ariane vers la liste des serveurs

---

### ServersDeployComponent — `/servers/:host/:username/deploy`

Vue de progression du déploiement en cours sur un serveur.

---

### ServersResourcesComponent — `/servers/:host/:username/resources`

Moniteur de ressources système en temps réel, alimenté via SSH.

Métriques affichées :
- **CPU** — barre d'utilisation (user + sy + io) et charge moyenne (1/5/15 min)
- **RAM** — barre double segment (vert = utilisé, jaune = cache/buffers) + métriques détaillées
- **Swap** — barre d'utilisation et taille
- **Températures** — capteurs lm-sensors, groupés par puce, colorés selon les seuils high/crit
- **Disques** — partitions `df -hP`, badge 🔒 pour LUKS et LVM-over-LUKS
- **Réseau** — vitesse RX/TX instantanée (delta sur 1 s via `/proc/net/dev`)
- **Uptime** — durée de fonctionnement
- **Utilisateurs** — sessions actives avec comptage par nom

Les fonctions de parsing SSH sont extraites dans `src/utils/serverResourceParsers.ts` et couvertes par des tests unitaires.

---

### OptionsComponent — `/options`
Paramètres de l'application.

Fonctionnalités :
- Activer/désactiver l'authentification biométrique
- **Préférences graphiques** — sous-composant dédié permettant de choisir :
  - La famille de police : Sans-sérif, Sérif, Mono
  - La taille de police : 5 niveaux de Très petit à Très grand (facteur 0.8 à 1.3)
  - Les préférences sont persistées en SQLite et appliquées via des variables CSS (`--app-font-family`, `--app-font-scale`)
- Voir le changelog
- Vider le cache
- Historique des migrations de données
- **Page ERPLibre** (`/options/erplibre`) — informations sur le projet, logo, liens officiels
- **Boutons d'erreur dans le dialogue d'application** — copier le message d'erreur dans le presse-papier, ouvrir un ticket GitHub pré-rempli

---

### OptionsProcessesComponent — `/options/processes`

Journal des processus de transcription et de téléchargement de modèle.

Fonctionnalités :
- Liste tous les enregistrements `ProcessRecord` (plus récent en tête), avec icône selon le type et statut coloré.
- Pendant l'exécution : affiche un spinner et le pourcentage si > 0.
- Clic sur un élément → **modal de détail** : statut, horodatage de démarrage et de fin, durée, message d'erreur, résultat (texte transcrit ou URL), panneau de débogage (log JSON horodaté, style monospace vert).
- **Bouton de navigation** `›` : pour une transcription, navigue vers la note associée (`/note/:noteId`) ; pour un téléchargement, navigue vers `/options/transcription`.
- **Nettoyer l'historique** — confirmation puis suppression de tous les enregistrements via `ProcessService.clearAll()`.

---

### OptionsCodeComponent — `/options/code`

Navigateur de code source multi-mode : parcourt et affiche des fichiers de code avec coloration syntaxique, rendu Markdown et affichage d'images.

#### Modes de connexion

| Mode | Bouton | Description |
|------|--------|-------------|
| **Bundle** | 💾 Bundle | Sources de l'app bundlées à la compilation dans `/repo/`. Aucune connexion requise. |
| **SSH Chemin** | 🔑 SSH Chemin | Serveur SSH sélectionné depuis la liste, workspace choisi dans un sélecteur ou chemin libre. |
| **SSH URL** | 🔗 SSH URL | Dépôts du manifeste ERPLibre bundlés à la compilation dans `/repos/{slug}/`. Sélection par chip (nom + révision). |

#### Panneau de configuration (`code-setup`)

- **Sélecteur de mode** — 3 boutons toggle.
- **Bundle** : connexion immédiate à `/repo/index.json`.
- **SSH Chemin** :
  - Sélecteur de serveur (liste des serveurs enregistrés).
  - Une fois le serveur sélectionné : liste des workspaces SSH (`ServerService.getWorkspaces`) cliquable, puis champ de chemin libre avec expansion `~/`.
  - Bouton « Connecter ».
- **SSH URL** :
  - Chips des projets du manifeste bundlés (nom + révision) lus depuis `/repos/manifest.json`.
  - Sélection d'un chip → connexion immédiate au bundle `/repos/{slug}/`.

#### Panneau explorateur (`code-explorer`)

Arborescence de fichiers : icône 📁/📄, clic pour entrer dans un dossier ou ouvrir un fichier. Chemin actuel affiché, bouton « ↑ Parent » pour remonter.

#### Panneau de visualisation (`code-viewer`)

Affiché lors de l'ouverture d'un fichier :

| Contrôle | Condition | Action |
|----------|-----------|--------|
| Badge langue | toujours | Indique la langue détectée (python, typescript, json, scss, shell, markdown, image) |
| Bouton 🖼 Image | fichier image | Bascule entre code hexadécimal et affichage `<img>` |
| Bouton 👁 Rendu | fichier `.md` | Bascule entre source brute et rendu HTML via `innerHTML` |
| Bouton ✎ Modifier | mode SSH uniquement | Rend la ligne active éditable via `writeLine()` |

**Coloration syntaxique** (`src/components/options/code/syntax_highlight.ts`) :

Sans dépendance externe. Tokeniseur caractère par caractère pour :
- **Python** : mots-clés, builtins, chaînes (préfixe `f/b/r/u`, triple quotes), décorateurs `@`, nombres, noms de `def`/`class`.
- **TypeScript/JS** : mots-clés, types (`string`, `number`…), builtins, template literals, commentaires `//` et `/* */`, appels de fonction (lookahead `(`).
- **JSON** : clés (`hl-key`) vs valeurs (`hl-str`), nombres négatifs, `null`/`true`/`false`.
- **SCSS** : `--css-vars`, `$variables`, `@rules`, couleurs hex, nombres+unités.
- **Shell** : mots-clés, `$VAR`/`${VAR}`, chaînes, commentaires `#`.

Toutes les couleurs passent par des variables CSS (`--hl-kw`, `--hl-str`, `--hl-comment`, etc.) définies dans `options_code_component.scss` avec des valeurs par défaut style Monokai.

## Classe de base `EnhancedComponent`

Tous les composants héritent d'`EnhancedComponent` qui fournit :
- Injection de dépendances (accès aux services)
- Accès à l'`EventBus`
- Helpers communs