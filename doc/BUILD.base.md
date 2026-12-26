<!---------------------------->
<!-- multilingual suffix: en, fr -->
<!-- no suffix: en -->
<!---------------------------->

<!-- [en] -->
# Build and deployment

## Prerequisites

- Node.js + npm
- Android SDK + ADB, and the JDK the project compiles with
- A connected Android device or a running emulator

### Android SDK and JDK

`./install-android.sh` installs them, on a host with apt, dnf, pacman or
zypper; each run installs only what is missing, so it can be run again
after a version change:

- the JDK of `android/app/capacitor.build.gradle` (`VERSION_21`), cmake,
  g++, unzip, wget and git, through `sudo` when one is missing;
- the command-line tools, platform-tools, the platform and build-tools of
  `compileSdkVersion` (`android/variables.gradle`) and the NDK AGP expects;
- a block between `# >>> ERPLibre Android` markers in `~/.bashrc`, which
  exports `JAVA_HOME`, `ANDROID_HOME`, `ANDROID_SDK_ROOT` and the `PATH`,
  replaced in place at each run;
- the native sources and the host tools (below).

The SDK goes to `$ANDROID_HOME`, otherwise `$ANDROID_SDK_ROOT`, otherwise
`~/android` when an earlier install left its tools there, otherwise
`~/Android/Sdk`, the directory of Android Studio. `--print-sdk-root` and
`--print-java-home` write the SDK and the JDK it picks, and `--check` each
missing piece (JDK, SDK tools, platform, NDK, native sources), without
installing anything; ERPLibre's build scripts read them from there. `--no-system`
skips the system packages, `--no-bashrc` leaves `~/.bashrc` alone.

### On the phone

- Android 7.0 (API 24, `minSdkVersion`) or later
- **Android System WebView 111 or later**. 111 is the Chrome of Vite's
  default build target (`baseline-widely-available`, chrome111 in Vite 8):
  the bundle holds syntax an older WebView cannot parse, such as `?.` and
  `??`. On such a WebView the boot screen replaces « Démarrage… » with a
  request, in the phone's language, to update Android System WebView, and a
  button to its Play Store page. The watchdog is inline in `src/index.html`,
  in ES5; `src/__tests__/bootWatchdog.test.ts` checks that its `MIN_CHROME`
  follows Vite's target and that no inline script of the page holds
  ES2015+ syntax

### Host protoc and flatc

`install-android.sh` clones the native sources at published tags:
SentencePiece `v0.2.3` (`android/app/src/main/cpp/sentencepiece/`) and
whisper.cpp `v1.9.6` (`android/app/src/main/cpp/whisper/`); ERPLibre's
mobile manifest pins the same tags. SentencePiece `v0.2.3` fetches protobuf
and flatbuffers, whose CMake builds `protoc` and `flatc` for the phone, then
runs them on the build machine: the native build stops on « Exec format
error ». Gradle passes it tools built for the host instead
(`SPM_PROTOC_EXECUTABLE`, `SPM_FLATC_EXECUTABLE`), in the exact versions
SentencePiece's `CMakeLists.txt` names.

`android/tools/build-host-tools.sh` builds them once per version and per
machine, in a cache shared by every checkout and worktree:
`${XDG_CACHE_HOME:-~/.cache}/erplibre/protoc-<version>/bin/protoc` and
`…/flatc-<version>/bin/flatc`. It reuses the sources Gradle already
fetched, otherwise clones them, and refuses a binary whose version differs;
`build-host-tools.sh protoc` or `flatc` builds only that one.
`--print-path protoc|flatc` writes the expected path without building
anything, and nothing when that tool is not needed (no SentencePiece, or
one that embeds protobuf-lite, such as `v0.2.1`); Gradle reads the paths
from it. Debian's `protobuf-compiler` and `flatbuffers-compiler` are other
versions and do not fit.

`install-android.sh` and ERPLibre's mobile setup
(`./mobile/install_mobile_dev.sh`) build them, and
`./mobile/compile_and_run.sh` offers to build whatever is missing.
`BUNDLE_SKIP_WHISPER=1` skips the native build, and with it the need.

## npm commands

| Command | Description |
|---------|-------------|
| `npm run build` | Production build (Vite) |
| `npm run build:dev` | Development build |
| `npm run build:staging` | Staging build |
| `npm run bsr` | Build + Capacitor sync + run Android |
| `npm run gencomp <name>` | Generate a new Owl component |
| `npm test` | Run the unit tests (Vitest) |
| `npm run licences:native` | Regenerate the Android native licence list |

### Native licence list

Options › Third-party licences lists the Android native libraries from
`src/assets/licenses/native-android.json`, generated from the build: the
Licensee report of the release dependencies, the Capacitor plugin projects
and the C++ code kept in the `.so` files. `nativeLicences.test.ts` fails
after a change of a native dependency, a plugin or `WHISPER_TAG` /
`SPM_TAG` in `install-android.sh` until `npm run licences:native`
regenerates the list. Run it with the two clones at the tags of
`install-android.sh` and after one native build, whose CMake directory
holds the sources SentencePiece fetches: the script warns when a clone is
at another version or a licence text is missing, and logs each dependency
that declares no licence. A Maven artifact under MIT or BSD terms takes its
own LICENSE, copyright notice included, from
`src/assets/licenses/maven/<groupId>.<artifactId>.txt`: the test also fails
for a new one until that file is copied from the artifact's jar, or from
its repository at that version when the jar carries none.

## Tests

### Running the tests

From the repository root:

<!-- [fr] -->
# Build et déploiement

## Prérequis

- Node.js + npm
- Android SDK + ADB, et le JDK avec lequel le projet compile
- Appareil Android connecté ou émulateur actif

### SDK Android et JDK

`./install-android.sh` les installe, sur un hôte qui a apt, dnf, pacman ou
zypper ; chaque passage n'installe que ce qui manque, si bien qu'il se
relance après un changement de version :

- le JDK de `android/app/capacitor.build.gradle` (`VERSION_21`), cmake,
  g++, unzip, wget et git, par `sudo` quand l'un manque ;
- les outils en ligne de commande, platform-tools, la plateforme et les
  build-tools de `compileSdkVersion` (`android/variables.gradle`) et le NDK
  qu'attend AGP ;
- un bloc entre les marqueurs `# >>> ERPLibre Android` de `~/.bashrc`, qui
  exporte `JAVA_HOME`, `ANDROID_HOME`, `ANDROID_SDK_ROOT` et le `PATH`,
  remplacé sur place à chaque passage ;
- les sources natives et les outils hôtes (ci-dessous).

Le SDK va dans `$ANDROID_HOME`, sinon `$ANDROID_SDK_ROOT`, sinon `~/android`
quand une installation précédente y a laissé ses outils, sinon
`~/Android/Sdk`, le dossier d'Android Studio. `--print-sdk-root` et
`--print-java-home` écrivent le SDK et le JDK retenus, et `--check` chaque
pièce absente (JDK, outils du SDK, plateforme, NDK, sources natives), sans
rien installer ; les scripts de compilation d'ERPLibre les y lisent. `--no-system` saute les
paquets système, `--no-bashrc` laisse `~/.bashrc` tel quel.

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

### protoc et flatc hôtes

`install-android.sh` clone les sources natives à des tags publiés :
SentencePiece `v0.2.3` (`android/app/src/main/cpp/sentencepiece/`) et
whisper.cpp `v1.9.6` (`android/app/src/main/cpp/whisper/`) ; le manifeste
mobile d'ERPLibre fige les mêmes tags. SentencePiece `v0.2.3` récupère
protobuf et flatbuffers, dont le CMake construit `protoc` et `flatc` pour
le téléphone, puis les exécute sur la machine de compilation : la
compilation native s'arrête sur « Exec format error ». Gradle lui passe à
la place des outils construits pour l'hôte (`SPM_PROTOC_EXECUTABLE`,
`SPM_FLATC_EXECUTABLE`), dans les versions exactes que nomme le
`CMakeLists.txt` de SentencePiece.

`android/tools/build-host-tools.sh` les construit une fois par version et
par machine, dans un cache partagé par chaque checkout et chaque worktree :
`${XDG_CACHE_HOME:-~/.cache}/erplibre/protoc-<version>/bin/protoc` et
`…/flatc-<version>/bin/flatc`. Il réutilise les sources que Gradle a déjà
récupérées, sinon les clone, et refuse un binaire d'une autre version ;
`build-host-tools.sh protoc` ou `flatc` ne construit que celui-là.
`--print-path protoc|flatc` écrit le chemin attendu sans rien construire,
et rien quand cet outil n'est pas requis (pas de SentencePiece, ou un qui
embarque protobuf-lite, comme `v0.2.1`) ; Gradle y lit les chemins. Les
`protobuf-compiler` et `flatbuffers-compiler` de Debian sont d'autres
versions et ne conviennent pas.

`install-android.sh` et l'installation mobile d'ERPLibre
(`./mobile/install_mobile_dev.sh`) les construisent, et
`./mobile/compile_and_run.sh` propose de construire ce qui manque.
`BUNDLE_SKIP_WHISPER=1` saute la compilation native, et le besoin avec
elle.

## Commandes npm

| Commande | Description |
|----------|-------------|
| `npm run build` | Build production (Vite) |
| `npm run build:dev` | Build développement |
| `npm run build:staging` | Build staging |
| `npm run bsr` | Build + Capacitor sync + run Android |
| `npm run gencomp <nom>` | Générer un nouveau composant Owl |
| `npm test` | Lancer les tests unitaires (Vitest) |
| `npm run licences:native` | Régénérer la liste des licences natives Android |

### Liste des licences natives

Options › Licences tierces liste les bibliothèques natives Android tirées
de `src/assets/licenses/native-android.json`, générée à partir de la
construction : le rapport Licensee des dépendances de release, les
greffons Capacitor et le code C++ gardé dans les `.so`.
`nativeLicences.test.ts` échoue après le changement d'une dépendance
native, d'un greffon ou de `WHISPER_TAG` / `SPM_TAG` dans
`install-android.sh`, jusqu'à ce que `npm run licences:native` régénère la
liste. Lancez-la avec les deux clones aux tags d'`install-android.sh` et
après une compilation native, dont le répertoire CMake contient les
sources que récupère SentencePiece : le script avertit quand un clone est
à une autre version ou qu'un texte de licence manque, et journalise chaque
dépendance qui ne déclare aucune licence. Un artefact Maven sous MIT ou BSD
prend sa propre LICENSE, mention de copyright comprise, dans
`src/assets/licenses/maven/<groupId>.<artifactId>.txt` : le test échoue
aussi pour un nouvel artefact tant que ce fichier n'est pas copié depuis
son jar, ou depuis son dépôt à cette version quand le jar n'en porte pas.

## Tests

### Lancer les tests

Depuis la racine du dépôt :

<!-- [common] -->
```bash
./mobile/run_tests.sh
```

<!-- [en] -->
Or directly from `erplibre_home_mobile`:

<!-- [fr] -->
Ou directement depuis `erplibre_home_mobile` :

<!-- [common] -->
```bash
npm test
```

<!-- [en] -->
### Test files

Located in `src/__tests__/`:

| File | Coverage |
|------|----------|
| `appService.test.ts` | Application CRUD, initialisation regression |
| `databaseService.test.ts` | SQLite operations, encryption (key generation, reuse, uniqueness) |
| `biometryUtils.test.ts` | Biometric gate — 5 cases (disabled, unset, no sensor, success, failure) |
| `dataMigration.test.ts` | SecureStorage → SQLite migration |
| `migrationService.test.ts` | Migration runner, versioning |
| `migrationPopup.test.ts` | Post-migration notification dialog |
| `noteService.test.ts` | Note CRUD, tags, intents |

### Capacitor mocks

Native plugins are mocked in `src/__mocks__/`:

| Mock | Implementation |
|------|----------------|
| `@capacitor-community/sqlite` | In-memory DB (Map), connection handling |
| `capacitor-secure-storage-plugin` | In-memory dictionary, exposes `_store` for tests |
| `@aparajita/capacitor-biometric-auth` | Driven by `_setShouldSucceed()` / `_setAvailable()` / `_reset()` |
| `@capacitor/dialog` | No-op |
| `@capacitor/core` | No-op |
| `@odoo/owl` | Minimal stubs |

## Main script

<!-- [fr] -->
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

<!-- [common] -->
```bash
./mobile/compile_and_run.sh
```

<!-- [en] -->
Runs the full sequence:
1. `npm run build` — compiles the TypeScript/SCSS sources into `dist/`
2. `npx cap sync android` — syncs `dist/` into the native Android project
3. `npx cap run android` — launches the app on the device/emulator

## Environments

Vite automatically loads the matching `.env` file:

| File | Used for |
|------|----------|
| `.env.development` | `npm run build:dev` |
| `.env.staging` | `npm run build:staging` |
| `.env.production` | `npm run build` |

Available variables: see [ARCHITECTURE.md](./ARCHITECTURE.md#variables-denvironnement-vite).

## Generating a component

<!-- [fr] -->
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

<!-- [common] -->
```bash
npm run gencomp MonComposant
```

<!-- [en] -->
Creates an Owl component skeleton in `src/components/`.

## Android signing

The Capacitor configuration (`capacitor.config.json`) points to a debug keystore by default. For a production release, configure the signed keystore in `android/app/build.gradle`.

## Build output

<!-- [fr] -->
Crée un squelette de composant Owl dans `src/components/`.

## Signature Android

La configuration Capacitor (`capacitor.config.json`) pointe par défaut vers un keystore de debug. Pour une release production, configurer le keystore signé dans `android/app/build.gradle`.

## Sortie de build

<!-- [common] -->
```
dist/
├── index.html
├── assets/
│   ├── index-[hash].js
│   └── index-[hash].css
└── ...
```

<!-- [en] -->
Capacitor copies these files into `android/app/src/main/assets/public/`.

<!-- [fr] -->
Ces fichiers sont copiés par Capacitor dans `android/app/src/main/assets/public/`.
