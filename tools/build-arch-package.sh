#!/bin/sh
set -eu

# Turns the DEB built by Tauri into an Arch Linux package for Intel and AMD PCs.
# Run on Arch Linux after "tauri build --bundles deb". makepkg refuses to run
# as root, so a root caller names an ordinary user in MAKEPKG_USER.
root=$(cd "$(dirname "$0")/.." && pwd)
output="$root/native-tauri/target/release/bundle/pacman"
version=$(sed -n 's/^version = "\([^"]*\)"/\1/p' "$root/native-tauri/Cargo.toml" | head -n 1)
test -n "$version"
deb=$(find "$root/native-tauri/target/release/bundle/deb" -maxdepth 1 -name "*_${version}_amd64.deb" -print -quit)
if [ -z "$deb" ]; then
  echo "No DEB of version $version was found. Build it first." >&2
  exit 1
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/markdown-vision-arch.XXXXXX")
trap 'rm -rf "$work"' EXIT
cp "$root/native-tauri/arch/PKGBUILD" "$root/LICENSE" "$work/"
cp "$deb" "$work/application.deb"

# The runtime packages are checked when the package is installed.
set -- env MARKDOWN_VISION_VERSION="$version" PKGDEST="$work" PKGEXT=.pkg.tar.zst makepkg --force --nodeps
if [ "$(id -u)" -eq 0 ]; then
  : "${MAKEPKG_USER:?Set MAKEPKG_USER to an ordinary user; makepkg does not run as root}"
  chown -R "$MAKEPKG_USER" "$work"
  set -- runuser -u "$MAKEPKG_USER" -- "$@"
fi
(cd "$work" && "$@")

mkdir -p "$output"
rm -f "$output"/*.pkg.tar.zst
cp "$work/markdown-vision-$version-1-x86_64.pkg.tar.zst" "$output/"
echo "$output/markdown-vision-$version-1-x86_64.pkg.tar.zst"
