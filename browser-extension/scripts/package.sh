#!/usr/bin/env bash
# Builds dist/vault-extension.zip (top folder "vault-extension", for Chrome > Load unpacked).
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf dist && mkdir -p dist/vault-extension
cp -r manifest.json background.js content.js theme.js ui.js icons dist/vault-extension/
(cd dist && zip -qr vault-extension.zip vault-extension)
echo "built dist/vault-extension.zip"
