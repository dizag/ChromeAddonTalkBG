#!/usr/bin/env bash
# Пакет за Chrome Web Store / Edge Add-ons: dist/glas-bg-extension-<версия>.zip
# Проверява (и при нужда тегли) моделите, за да не качим LFS-пойнтъри.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
"$ROOT/scripts/prepare-assets.sh" "$ROOT/extension" >/dev/null
VER=$(node -p "require('$ROOT/extension/manifest.json').version")
OUT="$ROOT/dist/glas-bg-extension-$VER.zip"
mkdir -p "$ROOT/dist"
rm -f "$OUT"
( cd "$ROOT/extension" && zip -qr -X "$OUT" . -x '*.DS_Store' -x '*.tmp' -x 'README.md' )
echo "$OUT ($(du -h "$OUT" | cut -f1))"
