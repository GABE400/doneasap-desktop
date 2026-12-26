#!/usr/bin/env bash
set -euo pipefail

# Build DoneAsap POS Ubuntu (.deb & .AppImage) locally on Ubuntu/Debian.
# Usage:
#   ./scripts/build-ubuntu.sh                # build packages
#   ./scripts/build-ubuntu.sh --install-deps # install Ubuntu system deps first

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ "${1:-}" == "--install-deps" ]]; then
  echo "Installing Ubuntu Tauri v2 build dependencies..."
  sudo apt-get update
  sudo apt-get install -y \
    build-essential \
    curl \
    wget \
    file \
    libxdo-dev \
    libssl-dev \
    libayatana-appindicator3-dev \
    librsvg2-dev \
    libwebkit2gtk-4.1-dev \
    patchelf
fi

if ! command -v cargo >/dev/null 2>&1; then
  echo "Error: Rust (cargo) is not installed."
  echo "Install it via: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"
  exit 1
fi

if ! pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
  echo "Error: libwebkit2gtk-4.1-dev is missing."
  echo "Re-run with: ./scripts/build-ubuntu.sh --install-deps"
  exit 1
fi

VERSION="$(node -p "require('./src-tauri/tauri.conf.json').version")"
echo "Building DoneAsap POS v${VERSION} for Ubuntu Linux (.deb + .AppImage)..."

npm ci
npm run tauri -- build --bundles deb,appimage

DEB_FILE="$(find src-tauri/target/release/bundle/deb -name '*.deb' | head -n 1)"
APPIMAGE_FILE="$(find src-tauri/target/release/bundle/appimage -name '*.AppImage' | head -n 1)"

echo ""
echo "Build complete!"
if [[ -n "$DEB_FILE" ]]; then
  OUT_DEB="DoneAsap-POS-v${VERSION}-amd64.deb"
  cp "$DEB_FILE" "$OUT_DEB"
  echo "  Ubuntu .deb:  ${ROOT_DIR}/${OUT_DEB}"
  echo ""
  echo "Copy into doneasap-crm/public/downloads/:"
  echo "  cp \"${ROOT_DIR}/${OUT_DEB}\" ../doneasap-crm/public/downloads/"
fi
if [[ -n "$APPIMAGE_FILE" ]]; then
  echo "  AppImage:     ${ROOT_DIR}/${APPIMAGE_FILE}"
fi
