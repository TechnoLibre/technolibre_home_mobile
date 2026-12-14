#!/usr/bin/env bash
# Construit les outils de génération de code que la compilation croisée de
# sentencepiece vers Android exécute sur la machine HÔTE : `protoc` et
# `flatc`.
#
# Le problème qu'il règle
# -----------------------
# Un sentencepiece qui récupère protobuf ou flatbuffers par FetchContent dans
# son CMakeLists fait construire `protoc` et `flatc` pour la CIBLE, puis tente
# de les exécuter sur l'hôte afin de générer les .pb.cc et
# sentencepiece_lite_generated.h. Sur un hôte x86_64 visant arm64, cela donne :
#
#   /bin/sh: .../obj/arm64-v8a/protoc-<version>: Exec format error
#
# sentencepiece prévoit le cas : renseigner `SPM_PROTOC_EXECUTABLE` et
# `SPM_FLATC_EXECUTABLE` désactive la construction de ces outils pour la cible
# et utilise ceux qu'on lui donne. C'est le chemin de compilation croisée
# officiel, pas un contournement.
#
# Un outil n'est requis que si sentencepiece déclare son projet :
#   protoc  ←  FetchContent_Declare(protobuf …)
#   flatc   ←  FetchContent_Declare(flatbuffers …)
# Un sentencepiece qui embarque protobuf-lite (third_party/protobuf-lite, .pb.cc
# déjà générés) et ne déclare pas flatbuffers n'exécute aucun outil : rien
# n'est alors requis.
#
# La version doit correspondre EXACTEMENT à celle que sentencepiece récupère :
# le code généré et la bibliothèque d'exécution vont par paire. Le script lit
# donc le GIT_TAG de chaque projet dans le CMakeLists plutôt que de le coder en
# dur.
#
# Où vont les binaires
# --------------------
# Dans un cache PARTAGÉ hors des dépôts, une entrée par outil et par version
# (le GIT_TAG sans son « v ») :
#
#   ${XDG_CACHE_HOME:-~/.cache}/erplibre/protoc-<version>/bin/protoc
#   ${XDG_CACHE_HOME:-~/.cache}/erplibre/flatc-<version>/bin/flatc
#
# Chaque checkout et chaque worktree de l'application les réutilisent : un seul
# build par version et par machine. android/app/build.gradle obtient ces
# chemins en appelant `--print-path <outil>`, si bien que le calcul n'existe
# qu'ici.
#
# Un ancien protoc par checkout (android/tools/protoc/bin/protoc) de la bonne
# version est copié dans le cache plutôt que reconstruit ; Gradle ne le lit
# plus, il peut être supprimé ensuite.
#
# Usage
# -----
#   build-host-tools.sh                  construit (ou réutilise) chaque outil
#                                        requis
#   build-host-tools.sh protoc|flatc     seulement celui-là
#   build-host-tools.sh --print-path protoc|flatc
#                                        écrit sur stdout le chemin de l'outil,
#                                        qu'il existe ou non ; rien quand il
#                                        n'est pas requis. Ne construit rien.
#
# Codes de sortie : 0 succès ou rien à faire ; 1 version illisible, échec de
# compilation ou version produite différente de l'attendue ; 2 argument
# inconnu.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ANDROID_DIR="$(dirname "$HERE")"
APP_DIR="$ANDROID_DIR/app"
SPM_CMAKE="$APP_DIR/src/main/cpp/sentencepiece/CMakeLists.txt"
LEGACY_PROTOC="$HERE/protoc/bin/protoc"
CACHE_ROOT="${XDG_CACHE_HOME:-$HOME/.cache}/erplibre"

usage_error() {
    echo "$1" >&2
    echo "  attendu : rien, protoc, flatc, ou --print-path protoc|flatc" >&2
    exit 2
}

is_tool() {
    [[ "$1" == "protoc" || "$1" == "flatc" ]]
}

PRINT_PATH=""
TOOLS=(protoc flatc)
case "${1:-}" in
    "") ;;
    --print-path)
        PRINT_PATH="1"
        { [[ $# -eq 2 ]] && is_tool "$2"; } || usage_error "--print-path exige protoc ou flatc"
        TOOLS=("$2")
        ;;
    *)
        { [[ $# -eq 1 ]] && is_tool "$1"; } || usage_error "argument inconnu : $*"
        TOOLS=("$1")
        ;;
esac

if [[ ! -f "$SPM_CMAKE" ]]; then
    [[ -n "$PRINT_PATH" ]] && exit 0
    echo "sentencepiece absent : rien à faire, l'APK se construira sans MarianMT."
    echo "  attendu à $APP_DIR/src/main/cpp/sentencepiece/"
    exit 0
fi

# Projet FetchContent qui fournit l'outil $1.
fetch_name() {
    case "$1" in
        protoc) echo protobuf ;;
        flatc) echo flatbuffers ;;
    esac
}

# Version exigée de l'outil $1, lue à la source : le GIT_TAG de son projet
# sans le « v » de tête. Rend « none » quand sentencepiece ne déclare pas le
# projet, « missing » quand il le déclare sans GIT_TAG. Le nom du projet est
# pris sur la ligne de FetchContent_Declare( ou sur la suivante.
wanted_version() {
    local tag
    tag="$(awk -v want="$(fetch_name "$1")" '
        /FetchContent_Declare\(/ {
            name = $0; sub(/.*FetchContent_Declare\(/, "", name)
            gsub(/[[:space:]]/, "", name)
            if (name == "") { getline name; gsub(/[[:space:]]/, "", name) }
            inblock = (name == want); if (inblock) seen = 1; next }
        inblock && /GIT_TAG/ { tag = $2; gsub(/[[:space:]"]/, "", tag); print tag; done = 1; exit }
        END { if (!done) print (seen ? "missing" : "none") }
    ' "$SPM_CMAKE")"
    echo "${tag#v}"
}

# Version qu'annonce le binaire $1 : le dernier mot de la première ligne de
# `--version` (« libprotoc 36.2 » → 36.2, « flatc version 25.12.19 » →
# 25.12.19).
reported_version() {
    "$1" --version 2>/dev/null | awk 'NR == 1 {print $NF}'
}

# Vrai quand la version annoncée $1 correspond à la version exigée $2. flatc
# n'annonce que son numéro, sans le suffixe de date et de commit que certains
# tags portent (25.12.19-2026-02-06-03fffb2) : ce numéro suivi d'un tiret
# suffit.
version_matches() {
    [[ -n "$1" && ( "$1" == "$2" || "$2" == "$1"-* ) ]]
}

# Version que déclarent les sources $2 de l'outil $1, sans rien compiler :
# version.json de protobuf, macros de include/flatbuffers/base.h. Vide quand
# elle ne s'y lit pas, ce qui écarte ces sources.
source_version() {
    case "$1" in
        protoc)
            sed -n 's/.*"protoc_version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
                "$2/version.json" 2>/dev/null | head -1
            ;;
        flatc)
            awk '/#define FLATBUFFERS_VERSION_(MAJOR|MINOR|REVISION) / { v[$2] = $3; n++ }
                 END { if (n == 3) printf "%s.%s.%s\n",
                       v["FLATBUFFERS_VERSION_MAJOR"], v["FLATBUFFERS_VERSION_MINOR"],
                       v["FLATBUFFERS_VERSION_REVISION"] }' \
                "$2/include/flatbuffers/base.h" 2>/dev/null
            ;;
    esac
}

# Sources de l'outil $1 en version $2 que Gradle a déjà récupérées, complètes
# et de la bonne version ; rien sinon. Une protobuf qui déclare abseil-cpp en
# sous-module (jusqu'à la série 2x) l'exige présent ; les suivantes
# récupèrent abseil elles-mêmes.
gradle_sources() {
    local src
    while IFS= read -r src; do
        [[ -f "$src/CMakeLists.txt" ]] || continue
        version_matches "$(source_version "$1" "$src")" "$2" || continue
        if [[ "$1" == "protoc" ]] && grep -q abseil-cpp "$src/.gitmodules" 2>/dev/null \
            && [[ ! -d "$src/third_party/abseil-cpp/absl" ]]; then
            continue
        fi
        echo "$src"
        return 0
    done < <(find "$APP_DIR/.cxx" -maxdepth 7 -type d -name "$(fetch_name "$1")-src" 2>/dev/null)
}

# Installation atomique de $1 en $2 : copie à côté, puis renommage. Deux
# checkouts qui construisent en même temps ne laissent jamais un binaire à
# moitié écrit.
install_bin() {
    mkdir -p "$(dirname "$2")"
    install -m 0755 "$1" "$2.tmp.$$"
    mv -f "$2.tmp.$$" "$2"
}

# Configure et compile l'outil $1 depuis les sources $2 dans le dossier $3.
# La sortie de cmake va dans $3.log, dont la fin s'affiche en cas d'échec.
#
# protoc : protobuf_ABSL_PROVIDER=module sert la série 2x (abseil en
# sous-module) ; protobuf_FORCE_FETCH_DEPENDENCIES=ON sert les suivantes, qui
# sinon prendraient un abseil installé sur l'hôte, d'une autre version. Chaque
# série ignore l'option qu'elle ne connaît pas, sans le signaler
# (--no-warn-unused-cli).
# flatc : seul le compilateur est construit, ni bibliothèque ni tests.
compile_tool() {
    local tool="$1" src="$2" build="$3"
    local -a opts=()
    case "$tool" in
        protoc)
            opts=(-Dprotobuf_BUILD_TESTS=OFF -Dprotobuf_BUILD_EXAMPLES=OFF
                  -Dprotobuf_ABSL_PROVIDER=module
                  -Dprotobuf_FORCE_FETCH_DEPENDENCIES=ON -Dprotobuf_INSTALL=OFF)
            ;;
        flatc)
            opts=(-DFLATBUFFERS_BUILD_TESTS=OFF -DFLATBUFFERS_BUILD_FLATLIB=OFF
                  -DFLATBUFFERS_BUILD_FLATC=ON -DFLATBUFFERS_INSTALL=OFF)
            ;;
    esac
    echo "Configuration de $tool…"
    cmake --no-warn-unused-cli -S "$src" -B "$build" \
        -DCMAKE_BUILD_TYPE=Release "${opts[@]}" >"$build.log" 2>&1 \
        || build_failed "$tool" "$build.log"
    echo "Compilation de $tool (quelques minutes)…"
    cmake --build "$build" --target "$tool" -j"$(nproc)" >>"$build.log" 2>&1 \
        || build_failed "$tool" "$build.log"
}

# Affiche la fin du journal $2 de la construction de l'outil $1, puis arrête
# le script en code 1.
build_failed() {
    tail -n 30 "$2" >&2
    echo "Échec de la construction de $1 (fin du journal ci-dessus)." >&2
    exit 1
}

# Construit (ou réutilise) l'outil $1, exigé en version $2, en $3.
build_tool() {
    local tool="$1" wanted="$2" bin="$3" have work src repo
    if [[ -x "$bin" ]]; then
        # Un binaire en cache qui échoue n'annonce rien : il est reconstruit,
        # au lieu d'arrêter le script en silence sous set -e.
        have="$(reported_version "$bin" || true)"
        if version_matches "$have" "$wanted"; then
            echo "$tool $have déjà présent : $bin"
            return 0
        fi
        echo "$tool ${have:-?} en cache mais $wanted est attendu, reconstruction."
    fi

    if [[ "$tool" == "protoc" && -x "$LEGACY_PROTOC" ]] \
        && version_matches "$(reported_version "$LEGACY_PROTOC")" "$wanted"; then
        install_bin "$LEGACY_PROTOC" "$bin"
        echo "protoc $wanted repris de $LEGACY_PROTOC : $bin"
        echo "  $HERE/protoc/ peut être supprimé."
        return 0
    fi

    # La compilation se fait avec les outils de l'HÔTE, pas ceux du SDK
    # Android : leur absence s'annonce ici plutôt qu'au milieu de cmake.
    local cmd
    for cmd in git cmake c++; do
        if ! command -v "$cmd" >/dev/null 2>&1; then
            echo "« $cmd » absent : la construction de $tool l'exige." >&2
            echo "  Debian, Ubuntu : sudo apt install git cmake g++" >&2
            return 1
        fi
    done

    # Clone et build vivent dans un dossier de travail du cache, effacé à la
    # sortie quelle qu'elle soit ; seul le binaire reste.
    mkdir -p "$CACHE_ROOT"
    work="$(mktemp -d "$CACHE_ROOT/.$tool-work.XXXXXX")"
    WORKDIRS+=("$work")

    src="$(gradle_sources "$tool" "$wanted")"
    if [[ -n "$src" ]]; then
        echo "Sources $(fetch_name "$tool") réutilisées depuis le build Gradle : $src"
    else
        src="$work/src"
        case "$tool" in
            protoc) repo=https://github.com/protocolbuffers/protobuf.git ;;
            flatc) repo=https://github.com/google/flatbuffers.git ;;
        esac
        echo "Clonage de $(fetch_name "$tool") v$wanted…"
        git -c advice.detachedHead=false clone --quiet --depth=1 --branch "v$wanted" \
            --recurse-submodules --shallow-submodules "$repo" "$src"
    fi

    compile_tool "$tool" "$src" "$work/build"

    # Des sources d'une autre version produiraient un autre binaire : il est
    # refusé plutôt qu'installé sous le nom de la version attendue.
    have="$(reported_version "$work/build/$tool" || true)"
    if ! version_matches "$have" "$wanted"; then
        echo "$tool construit en version « $have », $wanted attendu : non installé." >&2
        echo "  sources : $src" >&2
        return 1
    fi

    install_bin "$work/build/$tool" "$bin"
    echo "$tool $have installé : $bin"
}

WORKDIRS=()
cleanup() {
    local d
    for d in "${WORKDIRS[@]}"; do
        rm -rf "$d"
    done
}
trap cleanup EXIT

BUILT=""
for tool in "${TOOLS[@]}"; do
    wanted="$(wanted_version "$tool")"
    if [[ "$wanted" == "none" ]]; then
        [[ -n "$PRINT_PATH" ]] && exit 0
        echo "sentencepiece ne récupère pas $(fetch_name "$tool") : aucun $tool hôte requis."
        continue
    fi
    if [[ "$wanted" == "missing" || -z "$wanted" ]]; then
        echo "Impossible de lire la version de $(fetch_name "$tool") dans $SPM_CMAKE" >&2
        exit 1
    fi
    bin="$CACHE_ROOT/$tool-$wanted/bin/$tool"
    if [[ -n "$PRINT_PATH" ]]; then
        echo "$bin"
        exit 0
    fi
    build_tool "$tool" "$wanted" "$bin"
    BUILT="1"
done

if [[ -n "$BUILT" ]]; then
    echo "Gradle les trouve seul au prochain build, dans chaque checkout."
fi
