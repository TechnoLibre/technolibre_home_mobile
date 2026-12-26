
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

```bash
./mobile/run_tests.sh
```

Or directly from `erplibre_home_mobile`:

```bash
npm test
```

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

```bash
./mobile/compile_and_run.sh
```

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

```bash
npm run gencomp MonComposant
```

Creates an Owl component skeleton in `src/components/`.

## Android signing

The Capacitor configuration (`capacitor.config.json`) points to a debug keystore by default. For a production release, configure the signed keystore in `android/app/build.gradle`.

## Build output

```
dist/
├── index.html
├── assets/
│   ├── index-[hash].js
│   └── index-[hash].css
└── ...
```

Capacitor copies these files into `android/app/src/main/assets/public/`.
