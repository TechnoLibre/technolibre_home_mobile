
# Build et déploiement

## Prérequis

- Node.js + npm
- Android SDK + ADB
- Appareil Android connecté ou émulateur actif

### Sur le téléphone

- Android 7.0 (API 24, `minSdkVersion`) ou plus récent
- **Android System WebView 111 ou plus récent**. 111 est le Chrome de la
  cible de build par défaut de Vite (`baseline-widely-available`, chrome111
  dans Vite 8) : le bundle contient une syntaxe qu'une WebView plus ancienne
  ne sait pas lire, comme `?.` et `??`. Sur une telle WebView, l'écran de
  démarrage remplace « Démarrage… » par une demande, dans la langue du
  téléphone, de mettre à jour Android System WebView, avec un bouton vers sa
  page du Play Store. Le garde est en ligne dans `src/index.html`, en ES5 ;
  `src/__tests__/bootWatchdog.test.ts` vérifie que son `MIN_CHROME` suit la
  cible de Vite et qu'aucun script en ligne de la page n'a de syntaxe
  ES2015+

### protoc hôte

Un SentencePiece (`android/app/src/main/cpp/sentencepiece/`, cloné à la
main) qui récupère protobuf construit `protoc` pour le téléphone, puis
l'exécute sur la machine de compilation : la compilation native s'arrête
sur « Exec format error ». Gradle lui passe à la place un `protoc` construit
pour l'hôte (`SPM_PROTOC_EXECUTABLE`), dans la version exacte de protobuf
que nomme le `CMakeLists.txt` de SentencePiece.

`android/tools/build-host-protoc.sh` le construit une fois par version et
par machine, dans un cache partagé par chaque checkout et chaque worktree :
`${XDG_CACHE_HOME:-~/.cache}/erplibre/protoc-<version>/bin/protoc`. Il
réutilise les sources protobuf que Gradle a déjà récupérées, sinon les
clone, et refuse un binaire d'une autre version. `--print-path` écrit le
chemin attendu sans rien construire, et rien quand aucun `protoc` n'est
requis (pas de SentencePiece, ou un qui embarque protobuf-lite) ; Gradle y
lit le chemin. Le `protobuf-compiler` de Debian est d'une autre version et
ne convient pas.

L'installation mobile d'ERPLibre (`./mobile/install_mobile_dev.sh`) le
construit, et `./mobile/compile_and_run.sh` propose de le construire quand
il manque. `BUNDLE_SKIP_WHISPER=1` saute la compilation native, et le
besoin avec elle.

## Commandes npm

| Commande | Description |
|----------|-------------|
| `npm run build` | Build production (Vite) |
| `npm run build:dev` | Build développement |
| `npm run build:staging` | Build staging |
| `npm run bsr` | Build + Capacitor sync + run Android |
| `npm run gencomp <nom>` | Générer un nouveau composant Owl |
| `npm test` | Lancer les tests unitaires (Vitest) |

## Tests

### Lancer les tests

Depuis la racine du dépôt :

```bash
./mobile/run_tests.sh
```

Ou directement depuis `erplibre_home_mobile` :

```bash
npm test
```

### Fichiers de test

Situés dans `src/__tests__/` :

| Fichier | Couverture |
|---------|-----------|
| `appService.test.ts` | CRUD applications, régression initialisation |
| `databaseService.test.ts` | Opérations SQLite, chiffrement (génération clé, réutilisation, unicité) |
| `biometryUtils.test.ts` | Gate biométrique — 5 cas (désactivé, non défini, capteur absent, succès, échec) |
| `dataMigration.test.ts` | Migration SecureStorage → SQLite |
| `migrationService.test.ts` | Runner de migrations, versionnage |
| `migrationPopup.test.ts` | Dialog de notification post-migration |
| `noteService.test.ts` | CRUD notes, tags, intents |

### Mocks Capacitor

Les plugins natifs sont mockés dans `src/__mocks__/` :

| Mock | Implémentation |
|------|----------------|
| `@capacitor-community/sqlite` | DB en mémoire (Map), gestion des connexions |
| `capacitor-secure-storage-plugin` | Dictionnaire en mémoire, expose `_store` pour les tests |
| `@aparajita/capacitor-biometric-auth` | Contrôlable via `_setShouldSucceed()` / `_setAvailable()` / `_reset()` |
| `@capacitor/dialog` | No-op |
| `@capacitor/core` | No-op |
| `@odoo/owl` | Stubs minimalistes |

## Script principal

```bash
./mobile/compile_and_run.sh
```

Exécute la séquence complète :
1. `npm run build` — compile les sources TypeScript/SCSS vers `dist/`
2. `npx cap sync android` — synchronise `dist/` dans le projet Android natif
3. `npx cap run android` — lance l'app sur l'appareil/émulateur

## Environnements

Vite charge automatiquement le fichier `.env` correspondant :

| Fichier | Utilisé pour |
|---------|-------------|
| `.env.development` | `npm run build:dev` |
| `.env.staging` | `npm run build:staging` |
| `.env.production` | `npm run build` |

Variables disponibles : voir [ARCHITECTURE.md](./ARCHITECTURE.md#variables-denvironnement-vite).

## Génération d'un composant

```bash
npm run gencomp MonComposant
```

Crée un squelette de composant Owl dans `src/components/`.

## Signature Android

La configuration Capacitor (`capacitor.config.json`) pointe par défaut vers un keystore de debug. Pour une release production, configurer le keystore signé dans `android/app/build.gradle`.

## Sortie de build

```
dist/
├── index.html
├── assets/
│   ├── index-[hash].js
│   └── index-[hash].css
└── ...
```

Ces fichiers sont copiés par Capacitor dans `android/app/src/main/assets/public/`.