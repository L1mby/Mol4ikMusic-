#!/usr/bin/env bash
# Builds the Rust core for Android and packages the APK.
#
# Requirements:
#   * Android NDK (set ANDROID_NDK_HOME or install via Android Studio)
#   * cargo-ndk            (cargo install cargo-ndk)
#   * Android SDK + Gradle (Android Studio, or an installed `gradle`)
#
# The script refuses to continue when a dependency is missing instead of
# producing a half-built APK.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

command -v cargo >/dev/null || die "cargo not found: install Rust from https://rustup.rs"
command -v cargo-ndk >/dev/null || die "cargo-ndk not found: cargo install cargo-ndk"

if [[ -z "${ANDROID_NDK_HOME:-}" && -z "${NDK_HOME:-}" ]]; then
  for candidate in "$HOME/Android/Sdk/ndk"/* "$ANDROID_HOME/ndk"/* /usr/lib/android-sdk/ndk/*; do
    [[ -d "$candidate" ]] && export ANDROID_NDK_HOME="$candidate" && break
  done
fi
[[ -n "${ANDROID_NDK_HOME:-}" ]] || die "Android NDK not found: set ANDROID_NDK_HOME"

echo "==> Rust targets"
for target in aarch64-linux-android armv7-linux-androideabi x86_64-linux-android; do
  rustup target add "$target" >/dev/null
done

echo "==> Building libmol4ik_jni.so"
cargo ndk \
  -t arm64-v8a -t armeabi-v7a -t x86_64 \
  -o android/app/src/main/jniLibs \
  build -p mol4ik-jni --release

echo "==> Gradle build"
if [[ -x ./gradlew ]]; then
  (cd android && ../gradlew assembleRelease)
elif command -v gradle >/dev/null; then
  (cd android && gradle assembleRelease)
else
  die "no Gradle found: open the android/ directory in Android Studio, or run 'gradle wrapper' once"
fi

APK="$(find android/app/build/outputs/apk -name '*.apk' -print -quit)"
[[ -n "$APK" ]] || die "APK was not produced"
echo "==> APK: $APK"
