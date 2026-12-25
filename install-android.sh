#!/usr/bin/env bash
# © 2026 TechnoLibre (http://www.technolibre.ca)
# License AGPL-3.0 or later (http://www.gnu.org/licenses/agpl)
#
# Installs what the Android build of the app needs on a Linux host: a JDK,
# the Android command-line tools, the SDK platform and build tools the
# project compiles against, the NDK, then the native sources (whisper.cpp,
# sentencepiece) and the host protoc and flatc.
#
# Every step checks what is already there, so a second run completes a first
# one that stopped and changes nothing on a machine that is ready.
#
#   ./install-android.sh                  install or complete
#   ./install-android.sh --no-system      skip the system packages (no sudo)
#   ./install-android.sh --no-bashrc      leave ~/.bashrc untouched
#   ./install-android.sh --print-sdk-root write the SDK root, install nothing
#   ./install-android.sh --print-java-home write the JDK home, install nothing
#   ./install-android.sh --check          write what is missing, install nothing
#
# SDK root: $ANDROID_HOME, else $ANDROID_SDK_ROOT (the name Google
# deprecated), else ~/android when a former run of this script installed the
# command-line tools there, else ~/Android/Sdk (Android Studio's default).
# --print-sdk-root writes it even when nothing is installed yet, so a caller
# sets the same one.
#
# --check writes, one per line, each piece the build needs and this script
# installs that is absent: the JDK, the command-line tools, platform-tools,
# the platform, the build tools, the NDK, the two native sources. It exits 0
# when nothing is, 1 otherwise; the host tools of step 8 have their own
# check (android/tools/build-host-tools.sh --print-path).
#
# JDK: the major version the Capacitor build compiles with, read in
# android/app/capacitor.build.gradle (JavaVersion.VERSION_<n>), 21 without it.
# --print-java-home writes the home of an installed JDK of that version, from
# $JAVA_HOME, then the JDK directories of the distributions ($JVM_DIR, by
# default /usr/lib/jvm and openSUSE's /usr/lib64/jvm), then javac on the
# PATH; it exits 1 when none fits. Gradle runs on that JDK, and its toolchain asks for that version.
#
# SDK platform and build tools: compileSdkVersion of android/variables.gradle
# (platforms;android-<n>, build-tools;<n>.0.0).
#
# System packages, for apt, pacman, dnf and zypper: the JDK, cmake and a C++
# compiler (step 8 builds protoc and flatc), unzip, wget and git. They are
# installed with sudo only when one is missing.
#
# ~/.bashrc receives one block between two marker lines, replaced on each
# run: JAVA_HOME, ANDROID_HOME, ANDROID_SDK_ROOT, and the SDK tools on the
# PATH. A shell opened before the run reads it after `source ~/.bashrc`.
set -euo pipefail

# Absolute: the steps change directory, so a relative $0 no longer resolves.
APP_ROOT="$(cd "$(dirname "$0")" && pwd)"

# Published tags of the native sources cloned in steps 6 and 7. A tag, not
# master: two machines set up on different days build the same code.
# sentencepiece v0.2.3 fetches protobuf and flatbuffers, whose protoc and
# flatc must run on the host: android/tools/build-host-tools.sh builds them
# (step 8). ERPLibre's manifest/git_manifest_mobile_home.xml pins the same
# tags.
WHISPER_TAG="v1.9.6"
SPM_TAG="v0.2.3"

# The NDK that the Android Gradle plugin of android/build.gradle (8.13)
# expects by default; the JNI builds of whisper.cpp and sentencepiece need it.
NDK_VERSION="27.0.12077973"
CMDLINE_TOOLS_ZIP="commandlinetools-linux-11076708_latest.zip"
CMDLINE_TOOLS_URL="https://dl.google.com/android/repository/${CMDLINE_TOOLS_ZIP}"
BASHRC_BEGIN="# >>> ERPLibre Android (install-android.sh) >>>"
BASHRC_END="# <<< ERPLibre Android (install-android.sh) <<<"
if [[ -n "${JVM_DIR:-}" ]]; then
  JVM_DIRS=("${JVM_DIR}")
else
  JVM_DIRS=(/usr/lib/jvm /usr/lib64/jvm)
fi

# Writes the JDK major version the build compiles with.
java_major() {
  local gradle="${APP_ROOT}/android/app/capacitor.build.gradle" major=""
  if [[ -f "${gradle}" ]]; then
    major="$(sed -n 's/.*JavaVersion\.VERSION_\([0-9][0-9]*\).*/\1/p' "${gradle}" | head -1)"
  fi
  printf '%s\n' "${major:-21}"
}

# Writes compileSdkVersion of android/variables.gradle, nothing without it.
compile_sdk() {
  local gradle="${APP_ROOT}/android/variables.gradle"
  [[ -f "${gradle}" ]] || return 0
  sed -n 's/.*compileSdkVersion *= *\([0-9][0-9]*\).*/\1/p' "${gradle}" | head -1
}

# Writes the SDK root (header of this file).
sdk_root() {
  if [[ -n "${ANDROID_HOME:-}" ]]; then
    printf '%s\n' "${ANDROID_HOME}"
  elif [[ -n "${ANDROID_SDK_ROOT:-}" ]]; then
    printf '%s\n' "${ANDROID_SDK_ROOT}"
  elif [[ -x "${HOME}/android/cmdline-tools/latest/bin/sdkmanager" ]]; then
    printf '%s\n' "${HOME}/android"
  else
    printf '%s\n' "${HOME}/Android/Sdk"
  fi
}

# Writes the major version of the JDK whose home is $1, nothing when $1 holds
# no javac.
jdk_major_of() {
  local javac="$1/bin/javac" version
  [[ -x "${javac}" ]] || return 0
  version="$("${javac}" -version 2>&1 | sed -n 's/^javac \([0-9][0-9]*\).*/\1/p' | head -1)"
  printf '%s\n' "${version}"
}

# Writes the home of an installed JDK of major version $1; exits 1 when none.
java_home_of() {
  local wanted="$1" candidate javac directory
  local candidates=()
  [[ -n "${JAVA_HOME:-}" ]] && candidates+=("${JAVA_HOME}")
  for directory in "${JVM_DIRS[@]}"; do
    for candidate in "${directory}"/*; do
      [[ -d "${candidate}" ]] && candidates+=("${candidate}")
    done
  done
  javac="$(command -v javac 2>/dev/null || true)"
  if [[ -n "${javac}" ]]; then
    candidates+=("$(dirname "$(dirname "$(readlink -f "${javac}")")")")
  fi
  for candidate in "${candidates[@]}"; do
    if [[ "$(jdk_major_of "${candidate}")" == "${wanted}" ]]; then
      readlink -f "${candidate}"
      return 0
    fi
  done
  return 1
}

# Writes the package manager family of this host: apt, pacman, dnf, zypper,
# or nothing.
package_family() {
  local family
  for family in apt-get pacman dnf zypper; do
    if command -v "${family}" >/dev/null 2>&1; then
      printf '%s\n' "${family%-get}"
      return 0
    fi
  done
}

# Installs the system packages of step 1 for JDK major version $1, through
# the package manager of the host. Does nothing when the JDK and every tool
# are already there.
install_system_packages() {
  local major="$1" missing=() tool
  java_home_of "${major}" >/dev/null || missing+=("JDK ${major}")
  for tool in cmake unzip wget git; do
    command -v "${tool}" >/dev/null 2>&1 || missing+=("${tool}")
  done
  command -v g++ >/dev/null 2>&1 || command -v c++ >/dev/null 2>&1 || missing+=("g++")
  if [[ ${#missing[@]} -eq 0 ]]; then
    echo "    JDK ${major}, cmake, g++, unzip, wget, git: already there."
    return 0
  fi
  echo "    missing: ${missing[*]}"
  case "$(package_family)" in
    apt)
      # DPkg::Lock::Timeout covers the dpkg lock, not the one on the package
      # lists, which a daily job or cloud-init holds on a fresh machine:
      # `apt-get update` then fails within a second. Only that failure is
      # retried, for up to five minutes; any other one (an unreachable
      # source, sudo refused) is shown once, and the install goes on with the
      # lists it has.
      local end=$(($(date +%s) + 300)) output
      until output="$(sudo apt-get -o DPkg::Lock::Timeout=120 update -qq 2>&1)"; do
        if ! grep -qiE "could not get lock|unable to lock" <<<"${output}"; then
          printf '%s\n' "${output}"
          echo "    apt-get update failed: installing with the current lists."
          break
        fi
        if [[ "$(date +%s)" -ge "${end}" ]]; then
          echo "    apt-get update: package lists still locked after 5 min."
          break
        fi
        sleep 2
      done
      sudo DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=600 \
        install -y "openjdk-${major}-jdk" cmake g++ unzip wget git
      ;;
    pacman)
      sudo pacman -S --needed --noconfirm \
        "jdk${major}-openjdk" cmake gcc unzip wget git
      ;;
    dnf)
      sudo dnf install -y \
        "java-${major}-openjdk-devel" cmake gcc-c++ unzip wget git
      ;;
    zypper)
      sudo zypper --non-interactive install --auto-agree-with-licenses \
        "java-${major}-openjdk-devel" cmake gcc-c++ unzip wget git
      ;;
    *)
      echo "No apt, pacman, dnf or zypper here: install them, then rerun with --no-system."
      return 1
      ;;
  esac
}

# Unpacks the command-line tools into $1/cmdline-tools/latest, unless its
# sdkmanager is already there. A latest/ left without sdkmanager by an
# interrupted run is replaced.
install_cmdline_tools() {
  local sdk="$1" tmp
  if [[ -x "${sdk}/cmdline-tools/latest/bin/sdkmanager" ]]; then
    echo "    already there: ${sdk}/cmdline-tools/latest"
    return 0
  fi
  tmp="$(mktemp -d)"
  # -O alone: wget2, Fedora's wget, does not take every option of wget 1.
  wget -O "${tmp}/${CMDLINE_TOOLS_ZIP}" "${CMDLINE_TOOLS_URL}"
  unzip -q "${tmp}/${CMDLINE_TOOLS_ZIP}" -d "${tmp}"
  mkdir -p "${sdk}/cmdline-tools"
  rm -rf "${sdk:?}/cmdline-tools/latest"
  mv "${tmp}/cmdline-tools" "${sdk}/cmdline-tools/latest"
  rm -rf "${tmp:?}"
}

# Writes the ~/.bashrc block for JDK home $1 and SDK root $2, in place of the
# previous one. The file is rewritten through its own path, so a ~/.bashrc
# that is a link (dotfiles kept elsewhere) stays a link. A begin marker with
# no end marker after it leaves the file untouched: the block's end is
# unknown, and everything after the marker would be dropped.
write_bashrc() {
  local java_home="$1" sdk="$2" bashrc="${HOME}/.bashrc" kept tmp
  touch "${bashrc}"
  if ! awk -v begin="${BASHRC_BEGIN}" -v end="${BASHRC_END}" '
      $0 == begin { open = 1 } $0 == end { open = 0 } END { exit open }' "${bashrc}"; then
    echo "    ${bashrc} has « ${BASHRC_BEGIN} » without its end line: left untouched."
    return 0
  fi
  kept="$(awk -v begin="${BASHRC_BEGIN}" -v end="${BASHRC_END}" '
    $0 == begin { skip = 1; next }
    $0 == end { skip = 0; next }
    !skip { print }' "${bashrc}")"
  tmp="$(mktemp)"
  {
    [[ -n "${kept}" ]] && printf '%s\n' "${kept}"
    printf '%s\n' "${BASHRC_BEGIN}"
    printf 'export JAVA_HOME="%s"\n' "${java_home}"
    printf 'export ANDROID_HOME="%s"\n' "${sdk}"
    printf 'export ANDROID_SDK_ROOT="%s"\n' "${sdk}"
    printf '%s\n' 'export PATH="$PATH:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator"'
    printf '%s\n' "${BASHRC_END}"
  } >"${tmp}"
  cat "${tmp}" >"${bashrc}"
  rm -f "${tmp}"
}

# Clones $2 at tag $3 into $1, unless $1 already exists.
clone_at_tag() {
  local destination="$1" url="$2" tag="$3"
  if [[ -d "${destination}" ]]; then
    echo "    already there: ${destination}"
    return 0
  fi
  mkdir -p "$(dirname "${destination}")"
  git -c advice.detachedHead=false clone --depth=1 --branch "${tag}" \
    "${url}" "${destination}"
}

# Writes each piece --check looks for that is absent (header of this file);
# exits 1 when one is.
check_installed() {
  local sdk compile missing=()
  sdk="$(sdk_root)"
  compile="$(compile_sdk)"
  java_home_of "$(java_major)" >/dev/null || missing+=("JDK $(java_major)")
  [[ -x "${sdk}/cmdline-tools/latest/bin/sdkmanager" ]] || missing+=("${sdk}/cmdline-tools/latest")
  [[ -x "${sdk}/platform-tools/adb" ]] || missing+=("${sdk}/platform-tools")
  if [[ -n "${compile}" ]]; then
    [[ -d "${sdk}/platforms/android-${compile}" ]] || missing+=("${sdk}/platforms/android-${compile}")
    [[ -d "${sdk}/build-tools/${compile}.0.0" ]] || missing+=("${sdk}/build-tools/${compile}.0.0")
  fi
  [[ -d "${sdk}/ndk/${NDK_VERSION}" ]] || missing+=("${sdk}/ndk/${NDK_VERSION}")
  [[ -d "${APP_ROOT}/android/app/src/main/cpp/whisper" ]] || missing+=("whisper.cpp ${WHISPER_TAG}")
  [[ -d "${APP_ROOT}/android/app/src/main/cpp/sentencepiece" ]] || missing+=("sentencepiece ${SPM_TAG}")
  [[ ${#missing[@]} -eq 0 ]] && return 0
  printf '%s\n' "${missing[@]}"
  return 1
}

SYSTEM=1
BASHRC=1
for argument in "$@"; do
  case "${argument}" in
    --print-sdk-root)
      sdk_root
      exit 0
      ;;
    --print-java-home)
      java_home_of "$(java_major)"
      exit $?
      ;;
    --check)
      check_installed
      exit $?
      ;;
    --no-system) SYSTEM="" ;;
    --no-bashrc) BASHRC="" ;;
    *)
      echo "unknown argument: ${argument}"
      exit 2
      ;;
  esac
done

JAVA_MAJOR="$(java_major)"
COMPILE_SDK="$(compile_sdk)"
SDK="$(sdk_root)"

echo "==> Step 1: system packages (JDK ${JAVA_MAJOR}, cmake, g++, unzip, wget, git)..."
if [[ -n "${SYSTEM}" ]]; then
  install_system_packages "${JAVA_MAJOR}"
else
  echo "    skipped (--no-system)."
fi
if ! JAVA_HOME="$(java_home_of "${JAVA_MAJOR}")"; then
  echo "No JDK ${JAVA_MAJOR} found (JAVA_HOME, ${JVM_DIRS[*]}, javac): the build compiles with Java ${JAVA_MAJOR}."
  exit 1
fi
export JAVA_HOME
export PATH="${JAVA_HOME}/bin:${PATH}"
echo "    JAVA_HOME=${JAVA_HOME}"

echo "==> Step 2: Android command-line tools in ${SDK}..."
install_cmdline_tools "${SDK}"
export ANDROID_HOME="${SDK}"
export ANDROID_SDK_ROOT="${SDK}"
export PATH="${PATH}:${SDK}/cmdline-tools/latest/bin:${SDK}/platform-tools:${SDK}/emulator"
SDKMANAGER="${SDK}/cmdline-tools/latest/bin/sdkmanager"

echo "==> Step 3: environment variables in ~/.bashrc..."
if [[ -n "${BASHRC}" ]]; then
  write_bashrc "${JAVA_HOME}" "${SDK}"
  echo "    written between the « ERPLibre Android » markers."
else
  echo "    skipped (--no-bashrc)."
fi

echo "==> Step 4: SDK licences, platform-tools, platform and build tools..."
# `yes` ends on SIGPIPE when sdkmanager stops reading: its status is not
# the step's.
{ yes 2>/dev/null || true; } | "${SDKMANAGER}" --sdk_root="${SDK}" --licenses >/dev/null
PACKAGES=("platform-tools")
if [[ -n "${COMPILE_SDK}" ]]; then
  PACKAGES+=("platforms;android-${COMPILE_SDK}" "build-tools;${COMPILE_SDK}.0.0")
else
  echo "    compileSdkVersion not found in android/variables.gradle: Gradle fetches the platform."
fi
"${SDKMANAGER}" --sdk_root="${SDK}" "${PACKAGES[@]}"

echo "==> Step 5: Android NDK ${NDK_VERSION}..."
"${SDKMANAGER}" --sdk_root="${SDK}" "ndk;${NDK_VERSION}"

echo "==> Step 6: whisper.cpp ${WHISPER_TAG}..."
clone_at_tag "${APP_ROOT}/android/app/src/main/cpp/whisper" \
  https://github.com/ggerganov/whisper.cpp.git "${WHISPER_TAG}"

echo "==> Step 7: sentencepiece ${SPM_TAG}..."
clone_at_tag "${APP_ROOT}/android/app/src/main/cpp/sentencepiece" \
  https://github.com/google/sentencepiece.git "${SPM_TAG}"

# The host protoc and flatc that the sentencepiece cross-build runs, in the
# cache shared by every checkout; nothing when none is needed.
echo "==> Step 8: host code generators (protoc, flatc)..."
bash "${APP_ROOT}/android/tools/build-host-tools.sh"

echo "==> Step 9: installed packages..."
"${SDKMANAGER}" --sdk_root="${SDK}" --list_installed
echo ""
echo "JAVA_HOME=${JAVA_HOME}"
echo "ANDROID_HOME=${SDK}"
echo "Android build toolchain ready."
if [[ -n "${BASHRC}" ]]; then
  echo "Run 'source ~/.bashrc' to apply the variables in a shell opened before."
fi
