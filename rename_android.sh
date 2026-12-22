#!/usr/bin/env bash
set -euo pipefail

# Usage:
# ./rename_android.sh "Nouveau Nom" "com.nouveau.package"
# ./rename_android.sh --check-tools
#
# Renames the Android project in place: the name and package strings, the
# applicationId, every textual occurrence of the old id, then the Java/Kotlin
# package directory. Everything that can refuse — a missing tool, an unclear
# source directory — is decided before the first file changes, so a refusal
# leaves the project as it was.
#
# --check-tools only checks the tools, with the same offer to install them,
# and exits 0 when they are all present. A caller that changes the project
# before calling the rename — `npx cap init` rewrites capacitor.config.json —
# runs it first, so a missing tool stops it before its own change too.

ANDROID_DIR="android"
STRINGS_FILE="$ANDROID_DIR/app/src/main/res/values/strings.xml"
GRADLE_FILE="$ANDROID_DIR/app/build.gradle"
SRC_MAIN="$ANDROID_DIR/app/src/main"
LANG_DIRS=("$SRC_MAIN/java" "$SRC_MAIN/kotlin")

# Every external command the script runs. Under set -e a missing one stops the
# script where it is first called: for rsync, after the ids are rewritten and
# before the sources move.
REQUIRED_TOOLS=(grep sed perl find xargs mkdir rsync rm dirname)

# Prints the Debian package that provides the command $1.
package_of() {
  case "$1" in
    find | xargs) echo "findutils" ;;
    grep | sed | perl | rsync) echo "$1" ;;
    *) echo "coreutils" ;;
  esac
}

# Fills MISSING_TOOLS with the commands of REQUIRED_TOOLS absent from PATH.
# Bash builtins only: the tools themselves may be the missing ones.
find_missing_tools() {
  local tool
  MISSING_TOOLS=()
  for tool in "${REQUIRED_TOOLS[@]}"; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      MISSING_TOOLS+=("$tool")
    fi
  done
}

# Returns when every tool is present. Otherwise names the missing ones and the
# apt command that installs them, offers to run that command when stdin is a
# terminal, and exits 1 unless the installation brings every tool back.
check_tools() {
  local tool package packages="" install_cmd answer
  find_missing_tools
  if ((${#MISSING_TOOLS[@]} == 0)); then
    return 0
  fi
  for tool in "${MISSING_TOOLS[@]}"; do
    package="$(package_of "$tool")"
    if [[ " $packages " != *" $package "* ]]; then
      packages="${packages:+$packages }$package"
    fi
  done
  install_cmd="sudo apt install $packages"
  echo "Erreur: commande(s) introuvable(s) : ${MISSING_TOOLS[*]}, aucun fichier modifié. Installer avec : $install_cmd / Error: missing command(s): ${MISSING_TOOLS[*]}, no file changed. Install with: $install_cmd" >&2
  if [[ -t 0 ]] && command -v apt >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1; then
    read -r -p "Lancer « $install_cmd » maintenant ? / Run it now? [o/N] " answer || answer=""
    case "$answer" in
      [oOyY]*)
        # packages is a space-separated list: word splitting is wanted.
        # shellcheck disable=SC2086
        if ! sudo apt install $packages; then
          echo "Erreur: installation échouée, aucun fichier modifié. / Error: installation failed, no file changed." >&2
          exit 1
        fi
        find_missing_tools
        if ((${#MISSING_TOOLS[@]} == 0)); then
          return 0
        fi
        echo "Erreur: toujours introuvable(s) : ${MISSING_TOOLS[*]}, aucun fichier modifié. / Error: still missing: ${MISSING_TOOLS[*]}, no file changed." >&2
        ;;
    esac
  fi
  exit 1
}

if [[ "${1:-}" == "--check-tools" ]]; then
  check_tools
  exit 0
fi

NEW_NAME="${1:?Missing app name}"
NEW_ID="${2:?Missing app id (package)}"

check_tools

if [[ ! -d "$ANDROID_DIR" ]]; then
  echo "Erreur: dossier ./android introuvable. Lance d'abord: npx cap add android"
  exit 1
fi

# 1) Récupérer l'ancien applicationId
OLD_ID="$(grep -E 'applicationId\s+"[^"]+"' -m1 "$GRADLE_FILE" | sed -E 's/.*applicationId\s+"([^"]+)".*/\1/')"
if [[ -z "$OLD_ID" ]]; then
  echo "Erreur: impossible de trouver applicationId dans $GRADLE_FILE"
  exit 1
fi

OLD_PATH="${OLD_ID//./\/}"
NEW_PATH="${NEW_ID//./\/}"

echo "Ancien ID : $OLD_ID"
echo "Nouveau ID: $NEW_ID"
echo "Nouveau nom: $NEW_NAME"
echo "Ancien path : $OLD_PATH"
echo "Nouveau path: $NEW_PATH"

# Prints the package directory of the source root $1 (java/ or kotlin/),
# relative to it, that moves to NEW_PATH; prints nothing when none moves.
#
# The directory holding MainActivity is the package as it stands on disk, and
# it wins over the applicationId of build.gradle: a run stopped halfway has
# already rewritten build.gradle to the new id and left the sources in the old
# directory, so the id alone names a directory that does not exist yet. A copy
# stopped before the old directory is removed leaves MainActivity in both, and
# the one outside NEW_PATH is the source. Without any MainActivity outside
# NEW_PATH, the directory of the old id moves when it exists.
source_dir_to_move() {
  local lang_dir="$1" file dir
  local -a found=()
  if [[ ! -d "$lang_dir" ]]; then
    return 0
  fi
  while IFS= read -r -d '' file; do
    dir="$(dirname "$file")"
    dir="${dir#"$lang_dir"/}"
    if [[ "$dir" != "$NEW_PATH" ]]; then
      found+=("$dir")
    fi
  done < <(find "$lang_dir" -type f \( -name MainActivity.java -o -name MainActivity.kt \) -print0)
  if ((${#found[@]} > 1)); then
    echo "Erreur: plusieurs MainActivity sous $lang_dir (${found[*]}), impossible de choisir le dossier à déplacer vers $NEW_PATH ; aucun fichier modifié. / Error: several MainActivity under $lang_dir (${found[*]}), cannot tell which directory moves to $NEW_PATH; no file changed." >&2
    return 1
  fi
  if ((${#found[@]} == 1)); then
    echo "${found[0]}"
  elif [[ "$OLD_PATH" != "$NEW_PATH" && -d "$lang_dir/$OLD_PATH" ]]; then
    echo "$OLD_PATH"
  fi
}

# One entry per LANG_DIRS entry: the directory that moves, or "".
MOVE_FROM=()
for LANG_DIR in "${LANG_DIRS[@]}"; do
  FROM="$(source_dir_to_move "$LANG_DIR")"
  if [[ -n "$FROM" && "$NEW_PATH/" == "$FROM/"* ]]; then
    # Copying a directory into its own subdirectory, then removing it, would
    # delete the copy along with it.
    echo "Erreur: le nouveau paquet $NEW_PATH est à l'intérieur de $FROM, déplacement impossible ; aucun fichier modifié. / Error: the new package $NEW_PATH is inside $FROM, cannot move it; no file changed." >&2
    exit 1
  fi
  if [[ -n "$FROM" && "$FROM" != "$OLD_PATH" ]]; then
    echo "Les sources de $LANG_DIR sont dans $FROM et non dans $OLD_PATH (applicationId de build.gradle), comme le laisse une exécution précédente interrompue : $FROM va dans $NEW_PATH. / The sources of $LANG_DIR are in $FROM, not in $OLD_PATH (build.gradle applicationId), as an interrupted previous run leaves them: $FROM moves to $NEW_PATH."
  fi
  MOVE_FROM+=("$FROM")
done

# 2) Mettre à jour app_name
if [[ -f "$STRINGS_FILE" ]]; then
  # Remplace <string name="app_name">...</string>
  perl -0777 -i -pe 's{(<string\s+name="app_name">).*?(</string>)}{$1'"$NEW_NAME"'$2}g' "$STRINGS_FILE"
  perl -0777 -i -pe 's{(<string\s+name="title_activity_main">).*?(</string>)}{$1'"$NEW_NAME"'$2}g' "$STRINGS_FILE"
  perl -0777 -i -pe 's{(<string\s+name="package_name">).*?(</string>)}{$1'"$NEW_ID"'$2}g' "$STRINGS_FILE"
  perl -0777 -i -pe 's{(<string\s+name="custom_url_scheme">).*?(</string>)}{$1'"$NEW_ID"'$2}g' "$STRINGS_FILE"
else
  echo "Attention: $STRINGS_FILE introuvable, je saute la maj app_name."
fi

# 3) Mettre à jour applicationId dans build.gradle
perl -i -pe 's/applicationId\s+"'"$OLD_ID"'"/applicationId "'"$NEW_ID"'"/g' "$GRADLE_FILE"

# 4) Remplacer occurrences texte de OLD_ID -> NEW_ID dans les fichiers Android (prudent mais efficace)
#    (évite node_modules, build, etc.)
find "$ANDROID_DIR" -type f \
  \( -name "*.java" -o -name "*.kt" -o -name "*.xml" -o -name "*.gradle" -o -name "*.properties" \) \
  -not -path "*/build/*" -print0 \
  | xargs -0 perl -i -pe 's/\Q'"$OLD_ID"'\E/'"$NEW_ID"'/g'

# 5) Moves each planned package directory to NEW_PATH, then rewrites the
#    package lines that name the old id or the directory the files came from
#    (its path with dots); the lines of subpackages carry the new id since
#    step 4. A source root with nothing planned is left alone, so a missing
#    kotlin/ is no error.
for i in "${!LANG_DIRS[@]}"; do
  LANG_DIR="${LANG_DIRS[$i]}"
  FROM="${MOVE_FROM[$i]}"
  if [[ -z "$FROM" ]]; then
    continue
  fi
  echo "Déplacement des sources dans $LANG_DIR : $FROM -> $NEW_PATH"
  mkdir -p "$LANG_DIR/$NEW_PATH"
  rsync -a "$LANG_DIR/$FROM/" "$LANG_DIR/$NEW_PATH/"
  rm -rf "${LANG_DIR:?}/$FROM"

  # Removes every directory left empty: the parents of FROM, and a NEW_PATH
  # created by an interrupted run for another id. Git keeps no empty
  # directory, so none of them holds anything of the project.
  find "$LANG_DIR" -mindepth 1 -type d -empty -delete

  # Java:   package ca.erplibre.home;
  # Kotlin: package ca.erplibre.home
  FROM_PKG="${FROM//\//.}"
  find "$LANG_DIR/$NEW_PATH" -type f \( -name "*.java" -o -name "*.kt" \) -print0 \
    | xargs -0 -r perl -i -pe '
        s/^(\s*package\s+)\Q'"$OLD_ID"'\E(\s*;?\s*)$/$1'"$NEW_ID"'$2/m;
        s/^(\s*package\s+)\Q'"$FROM_PKG"'\E(\s*;?\s*)$/$1'"$NEW_ID"'$2/m;
      '
done

echo "OK. Pense à lancer: npx cap sync android"
