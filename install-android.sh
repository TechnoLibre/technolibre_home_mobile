#!/usr/bin/env bash
set -e

# Install Android SDK on Ubuntu 24.04 (headless/server)

# Published tags of the native sources cloned in steps 6 and 7. A tag, not
# master: two machines set up on different days build the same code.
# sentencepiece v0.2.3 fetches protobuf and flatbuffers, whose protoc and
# flatc must run on the host: android/tools/build-host-tools.sh builds them
# (step 8). ERPLibre's manifest/git_manifest_mobile_home.xml pins the same
# tags.
# Absolute: step 2 changes directory, so a relative $0 no longer resolves.
APP_ROOT="$(cd "$(dirname "$0")" && pwd)"
WHISPER_TAG="v1.9.6"
SPM_TAG="v0.2.3"

# Step 1: Install Java
echo "==> Step 1: Installing Java 17 (and cmake, g++ for step 8)..."
sudo apt update
sudo apt install -y openjdk-17-jdk cmake g++
JAVA_HOME_PATH=/usr/lib/jvm/java-17-openjdk-amd64
if ! grep -q "JAVA_HOME=$JAVA_HOME_PATH" ~/.bashrc; then
    echo "export JAVA_HOME=$JAVA_HOME_PATH" >> ~/.bashrc
fi

# Step 2: Download Android Command Line Tools
echo "==> Step 2: Downloading Android Command Line Tools..."
ANDROID_HOME=$HOME/android
mkdir -p "$ANDROID_HOME/cmdline-tools"
cd "$ANDROID_HOME/cmdline-tools"

CMDLINE_TOOLS_ZIP="commandlinetools-linux-11076708_latest.zip"
wget -q --show-progress "https://dl.google.com/android/repository/$CMDLINE_TOOLS_ZIP"
unzip -q "$CMDLINE_TOOLS_ZIP"
rm "$CMDLINE_TOOLS_ZIP"
mv cmdline-tools latest

# Step 3: Configure environment variables
echo "==> Step 3: Configuring environment variables..."
EXPORT_BLOCK='
# Android SDK
export ANDROID_HOME=$HOME/android
export ANDROID_SDK_ROOT=$HOME/android
export PATH=$PATH:$ANDROID_HOME/cmdline-tools/latest/bin
export PATH=$PATH:$ANDROID_HOME/platform-tools
export PATH=$PATH:$ANDROID_HOME/emulator'

if ! grep -q "ANDROID_HOME=\$HOME/android" ~/.bashrc; then
    echo "$EXPORT_BLOCK" >> ~/.bashrc
fi

export ANDROID_HOME=$HOME/android
export ANDROID_SDK_ROOT=$HOME/android
export PATH=$PATH:$ANDROID_HOME/cmdline-tools/latest/bin
export PATH=$PATH:$ANDROID_HOME/platform-tools
export PATH=$PATH:$ANDROID_HOME/emulator

# Step 4: Install SDK components
echo "==> Step 4: Installing SDK components..."
yes | sdkmanager --licenses
sdkmanager "platform-tools"
sdkmanager "platforms;android-34"
sdkmanager "build-tools;34.0.0"

# Step 5: Install NDK (required for whisper.cpp JNI build)
echo "==> Step 5: Installing Android NDK..."
# Via Android Studio :
#   Tools → SDK Manager → SDK Tools → NDK (Side by side) → cocher → Apply
#
# Via ligne de commande :
sdkmanager "ndk;27.0.12077973"

# Step 6: Clone whisper.cpp (required for on-device audio transcription)
echo "==> Step 6: Cloning whisper.cpp..."
WHISPER_DST="$APP_ROOT/android/app/src/main/cpp/whisper"
if [ ! -d "$WHISPER_DST" ]; then
    mkdir -p "$(dirname "$WHISPER_DST")"
    git -c advice.detachedHead=false clone --depth=1 --branch "$WHISPER_TAG" \
        https://github.com/ggerganov/whisper.cpp.git "$WHISPER_DST"
    echo "whisper.cpp $WHISPER_TAG cloned to $WHISPER_DST"
else
    echo "whisper.cpp already present at $WHISPER_DST, skipping clone."
fi

# Step 7: Clone sentencepiece (required for MarianMT on-device translation)
echo "==> Step 7: Cloning sentencepiece..."
SPM_DST="$APP_ROOT/android/app/src/main/cpp/sentencepiece"
if [ ! -d "$SPM_DST" ]; then
    mkdir -p "$(dirname "$SPM_DST")"
    git -c advice.detachedHead=false clone --depth=1 --branch "$SPM_TAG" \
        https://github.com/google/sentencepiece.git "$SPM_DST"
    echo "sentencepiece $SPM_TAG cloned to $SPM_DST"
else
    echo "sentencepiece already present at $SPM_DST, skipping clone."
fi

# Step 8: Build the host protoc and flatc that the sentencepiece cross-build
# runs, into the cache shared by every checkout; nothing when none is needed.
echo "==> Step 8: Building host code generators (protoc, flatc)..."
bash "$APP_ROOT/android/tools/build-host-tools.sh"

# Step 9: Verify installation
echo "==> Step 9: Verifying installation..."
sdkmanager --list | grep "Installed packages" -A 50 | grep -v "^---"
echo ""
echo "ANDROID_HOME=$ANDROID_HOME"
echo ""
echo "Android SDK installation complete."
echo "Run 'source ~/.bashrc' to apply environment variables in your current shell."
