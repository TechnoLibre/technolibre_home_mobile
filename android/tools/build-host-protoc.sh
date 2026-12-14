#!/usr/bin/env bash
# Construit un `protoc` pour la machine HÔTE, nécessaire à la compilation
# croisée de sentencepiece vers Android.
#
# Le problème qu'il règle
# -----------------------
# Un sentencepiece qui récupère protobuf (FetchContent_Declare(protobuf …)
# dans son CMakeLists) fait construire `protoc` pour la CIBLE, puis tente de
# l'exécuter sur l'hôte afin de générer les .pb.cc. Sur un hôte x86_64 visant
# arm64, cela donne :
#
#   /bin/sh: .../obj/arm64-v8a/protoc-<version>: Exec format error
#
# sentencepiece prévoit le cas : renseigner `SPM_PROTOC_EXECUTABLE` désactive la
# construction de protoc pour la cible et utilise celui qu'on lui donne. C'est
# le chemin de compilation croisée officiel, pas un contournement.
#
# Un sentencepiece qui embarque protobuf-lite (third_party/protobuf-lite, .pb.cc
# déjà générés) n'exécute aucun protoc : rien n'est alors requis.
#
# La version doit correspondre EXACTEMENT à celle que sentencepiece récupère :
# le code généré et la bibliothèque d'exécution vont par paire. Le script lit
# donc la version dans son CMakeLists plutôt que de la coder en dur.
#
# Où va le binaire
# ----------------
# Dans un cache PARTAGÉ hors des dépôts, une entrée par version :
#
#   ${XDG_CACHE_HOME:-~/.cache}/erplibre/protoc-<version>/bin/protoc
#
# Chaque checkout et chaque worktree de l'application le réutilisent : un seul
# build par version et par machine. android/app/build.gradle obtient ce chemin
# en appelant `--print-path`, si bien que le calcul n'existe qu'ici.
#
# Un ancien protoc par checkout (android/tools/protoc/bin/protoc) de la bonne
# version est copié dans le cache plutôt que reconstruit ; Gradle ne le lit
# plus, il peut être supprimé ensuite.
#
# Usage
# -----
#   build-host-protoc.sh               construit (ou réutilise) le protoc requis
#   build-host-protoc.sh --print-path  écrit sur stdout le chemin du protoc
#                                      requis, qu'il existe ou non ; rien quand
#                                      aucun n'est requis. Ne construit rien.
#
# Codes de sortie : 0 succès ou rien à faire ; 1 version illisible, échec de
# compilation ou version produite différente de l'attendue ; 2 argument inconnu.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ANDROID_DIR="$(dirname "$HERE")"
APP_DIR="$ANDROID_DIR/app"
SPM_CMAKE="$APP_DIR/src/main/cpp/sentencepiece/CMakeLists.txt"
LEGACY_BIN="$HERE/protoc/bin/protoc"

PRINT_PATH=""
case "${1:-}" in
    "") ;;
    --print-path) PRINT_PATH="1" ;;
    *) echo "argument inconnu : $1 (attendu : rien ou --print-path)" >&2; exit 2 ;;
esac

if [[ ! -f "$SPM_CMAKE" ]]; then
    [[ -n "$PRINT_PATH" ]] && exit 0
    echo "sentencepiece absent : rien à faire, l'APK se construira sans MarianMT."
    echo "  attendu à $APP_DIR/src/main/cpp/sentencepiece/"
    exit 0
fi

# Version exigée, lue à la source. Rend « none » quand sentencepiece ne
# déclare pas protobuf, « missing » quand il le déclare sans GIT_TAG. Le nom
# du contenu est pris sur la ligne de FetchContent_Declare( ou sur la suivante.
WANTED="$(awk '
    /FetchContent_Declare\(/ {
        name = $0; sub(/.*FetchContent_Declare\(/, "", name)
        gsub(/[[:space:]]/, "", name)
        if (name == "") { getline name; gsub(/[[:space:]]/, "", name) }
        inblock = (name == "protobuf"); if (inblock) seen = 1; next }
    inblock && /GIT_TAG/ { tag = $2; gsub(/[[:space:]"]/, "", tag); print tag; done = 1; exit }
    END { if (!done) print (seen ? "missing" : "none") }
' "$SPM_CMAKE")"
WANTED="${WANTED#v}"

if [[ "$WANTED" == "none" ]]; then
    [[ -n "$PRINT_PATH" ]] && exit 0
    echo "sentencepiece ne récupère pas protobuf : aucun protoc hôte requis."
    exit 0
fi
if [[ "$WANTED" == "missing" || -z "$WANTED" ]]; then
    echo "Impossible de lire la version de protobuf dans $SPM_CMAKE" >&2
    exit 1
fi

CACHE_ROOT="${XDG_CACHE_HOME:-$HOME/.cache}/erplibre"
DEST="$CACHE_ROOT/protoc-$WANTED"
BIN="$DEST/bin/protoc"

if [[ -n "$PRINT_PATH" ]]; then
    echo "$BIN"
    exit 0
fi

# Rend la version que le binaire $1 annonce (« libprotoc 36.2 » → 36.2).
protoc_version() {
    "$1" --version 2>/dev/null | awk '{print $2}'
}

if [[ -x "$BIN" ]]; then
    HAVE="$(protoc_version "$BIN")"
    if [[ "$HAVE" == "$WANTED" ]]; then
        echo "protoc $HAVE déjà présent : $BIN"
        exit 0
    fi
    echo "protoc $HAVE en cache mais $WANTED est attendu, reconstruction."
fi

mkdir -p "$DEST/bin"

# Installation atomique : copie à côté, puis renommage. Deux checkouts qui
# construisent en même temps ne laissent jamais un binaire à moitié écrit.
install_bin() {
    install -m 0755 "$1" "$BIN.tmp.$$"
    mv -f "$BIN.tmp.$$" "$BIN"
}

if [[ -x "$LEGACY_BIN" && "$(protoc_version "$LEGACY_BIN")" == "$WANTED" ]]; then
    install_bin "$LEGACY_BIN"
    echo "protoc $WANTED repris de $LEGACY_BIN : $BIN"
    echo "  $HERE/protoc/ peut être supprimé."
    exit 0
fi

# Clone et build vivent dans un dossier de travail du cache, effacé à la
# sortie quelle qu'elle soit ; seul le binaire reste.
WORK="$(mktemp -d "$CACHE_ROOT/.protoc-work.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

# Source : celle que Gradle a déjà récupérée si elle est là et complète, sinon
# un clone. Une protobuf qui déclare abseil-cpp en sous-module (jusqu'à la
# série 2x) l'exige présent ; les suivantes récupèrent abseil elles-mêmes.
SRC="$(find "$APP_DIR/.cxx" -maxdepth 6 -type d -name protobuf-src 2>/dev/null | head -1 || true)"
if [[ -n "$SRC" && -f "$SRC/CMakeLists.txt" ]] \
    && { ! grep -q abseil-cpp "$SRC/.gitmodules" 2>/dev/null \
         || [[ -d "$SRC/third_party/abseil-cpp/absl" ]]; }; then
    echo "Sources protobuf réutilisées depuis le build Gradle : $SRC"
else
    SRC="$WORK/protobuf-src"
    echo "Clonage de protobuf v$WANTED avec ses sous-modules…"
    git -c advice.detachedHead=false clone --quiet --depth=1 --branch "v$WANTED" --recurse-submodules --shallow-submodules \
        https://github.com/protocolbuffers/protobuf.git "$SRC"
fi

# protobuf_ABSL_PROVIDER=module sert la série 2x (abseil en sous-module) ;
# protobuf_FORCE_FETCH_DEPENDENCIES=ON sert les suivantes, qui sinon
# prendraient un abseil installé sur l'hôte, d'une autre version. Chaque série
# ignore l'option qu'elle ne connaît pas, sans le signaler
# (--no-warn-unused-cli).
BUILD="$WORK/build"
echo "Configuration…"
cmake --no-warn-unused-cli -S "$SRC" -B "$BUILD" \
    -DCMAKE_BUILD_TYPE=Release \
    -Dprotobuf_BUILD_TESTS=OFF \
    -Dprotobuf_BUILD_EXAMPLES=OFF \
    -Dprotobuf_ABSL_PROVIDER=module \
    -Dprotobuf_FORCE_FETCH_DEPENDENCIES=ON \
    -Dprotobuf_INSTALL=OFF \
    >/dev/null

echo "Compilation de protoc (quelques minutes)…"
cmake --build "$BUILD" --target protoc -j"$(nproc)" >/dev/null

# Des sources Gradle d'une version antérieure produiraient un autre protoc :
# il est refusé plutôt qu'installé sous le nom de la version attendue.
BUILT="$(protoc_version "$BUILD/protoc")"
if [[ "$BUILT" != "$WANTED" ]]; then
    echo "protoc construit en version « $BUILT », $WANTED attendu : non installé." >&2
    echo "  sources : $SRC" >&2
    exit 1
fi

install_bin "$BUILD/protoc"
echo "protoc $BUILT installé : $BIN"
echo "Gradle le détectera seul au prochain build, dans chaque checkout."
