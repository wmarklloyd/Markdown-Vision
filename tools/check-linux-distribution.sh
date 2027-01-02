#!/bin/sh
set -eu

# Installs the built DEB in a clean Debian or Linux Mint container and runs the
# same desktop test as on Ubuntu. Run as root with the project at /work, the
# package at /package.deb and a writable folder at /evidence.

export DEBIAN_FRONTEND=noninteractive
. /etc/os-release
echo "Distribution: ${PRETTY_NAME:-unknown}"
apt-get update
# The package goes in first, so only what it declares has to satisfy it.
apt-get install -y /package.deb
dpkg-query -W markdown-vision libwebkit2gtk-4.1-0 libc6

# A weak version or symbol may be absent on an older system; anything else may not.
unresolved=$(ldd -r /usr/bin/markdown-vision 2>&1 | grep -E 'not found|undefined symbol' | grep -v 'weak version' || true)
if [ -n "$unresolved" ]; then
  echo "$unresolved"
  echo "::error title=Unresolved library symbols::${PRETTY_NAME:-unknown} cannot supply everything the program needs."
  exit 1
fi

apt-get install -y xvfb xauth dbus-x11 xdotool imagemagick xclip tesseract-ocr tesseract-ocr-eng \
  python3 python3-xlib x11-utils poppler-utils file fonts-dejavu-core
useradd --create-home tester
su -s /bin/sh tester -c 'cd /work && LANG=C.UTF-8 xvfb-run -a dbus-run-session -- sh tools/check-linux-lifecycle.sh \
  /usr/bin/markdown-vision tests/fixtures/Markdown-total-torture-test.md /evidence'
echo "::notice::${PRETTY_NAME:-unknown}: installed, opened, printed, edited and closed."
