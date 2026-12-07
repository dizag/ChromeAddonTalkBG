#!/usr/bin/env bash
# Изтегля моделните тежести за extension/ от първоизточниците (всички отворени:
# MIT за моделите/данните, Apache-2.0 за ORT — виж NOTICE.md).
# Употреба: scripts/prepare-assets.sh [targetDir]   (default: ../extension)
set -euo pipefail
DIR="${1:-$(cd "$(dirname "$0")/.." && pwd)/extension}"
cd "$DIR"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
sha() { if command -v sha256sum >/dev/null; then sha256sum | cut -d' ' -f1; else shasum -a 256 | cut -d' ' -f1; fi; }
check() { # check <file> <sha256>
  local got; got=$(sha <"$1")
  [ "$got" = "$2" ] || { echo "SHA256 MISMATCH $1: $got != $2"; rm -f "$1"; exit 1; }
}
fetch() { # fetch <dest> <url> <sha256>  (HTTPS only, hash-pinned)
  local dest="$1" url="$2" want="$3"
  # вече е тук и е верният файл (а не LFS-пойнтър или стара версия)
  [ -f "$dest" ] && [ "$(sha <"$dest")" = "$want" ] && return 0
  mkdir -p "$(dirname "$dest")"
  echo "downloading $dest"
  curl -fsSL --proto '=https' --tlsv1.2 --retry 2 -o "$TMP/dl" "$url"
  check "$TMP/dl" "$want"
  mv "$TMP/dl" "$dest"
}
HF=https://huggingface.co/monydochev/bgmtts2/resolve/main
UNPKG=https://unpkg.com/onnxruntime-web@1.20.1/dist
# бърз модел (bgmtts2q)
fetch models/bgmtts2q/text.fp16.onnx "$HF/text.fp16.onnx" c15474d6576b480438502b0225dc94c20536b4df3e77ed5470d349c1c3e0a598
fetch models/bgmtts2q/decoder.mix.onnx "$HF/decoder.mix.onnx" 777e6d3c82a9ccfa9f9ef2d9766d85d3bdd7330955447fd3835c8576b8465103
# качествен модел (bgmtts2); decoder-ът се зарежда на две части
fetch models/bgmtts2/text.onnx "$HF/text.onnx" b142c5e6d345ea62fd8f7e3773a36f14c9fdfbf58e57679345b3d979cf6e7a2d
DEC_SHA=4c12ed692698bbd3beec27059e1a59f02a3d9e0f3b53b6cad4d0820da3d57e39
if [ "$(cat models/bgmtts2/decoder.onnx.part00 models/bgmtts2/decoder.onnx.part01 2>/dev/null | sha)" != "$DEC_SHA" ]; then
  echo "downloading models/bgmtts2/decoder.onnx (split in 2 parts)"
  curl -fsSL --proto '=https' --tlsv1.2 --retry 2 -o "$TMP/decoder.onnx" "$HF/decoder.onnx"
  check "$TMP/decoder.onnx" "$DEC_SHA"
  mkdir -p models/bgmtts2
  ( cd "$TMP" && split -b 18600000 decoder.onnx part )
  mv "$TMP/partaa" models/bgmtts2/decoder.onnx.part00
  mv "$TMP/partab" models/bgmtts2/decoder.onnx.part01
fi
# модел за ударения
fetch stress/small.onnx.part00 "$HF/stress_small.onnx" 608529df8a9050bb18e2c2ba586b0d5bc7aa095ad91cf0c470b20d3cfef6f5c8
# G2P данни от python пакета (същите файлове, MIT)
EN_SHA=d0a50f4d8d9214c3c62bcbad65f702cef0d6226727bea370d0e76f9e15646335
VOC_SHA=3e96eb31eae896b2ec2fd982c6626e6d2259f5ccdca6a259b1df7cb9ec0eb868
if [ "$(sha <g2p/en_bg.tsv.gz 2>/dev/null)" != "$EN_SHA" ] || [ "$(sha <stress/vocab.txt 2>/dev/null)" != "$VOC_SHA" ]; then
  echo "downloading bgmtts2 package (for en_bg.tsv.gz + vocab.txt)"
  curl -fsSL --proto '=https' --tlsv1.2 --retry 2 -o "$TMP/bgmtts2.whl" "$HF/bgmtts2-0.4.1-py3-none-any.whl"
  mkdir -p g2p stress "$TMP/whl"
  unzip -joq "$TMP/bgmtts2.whl" "bgmtts2/data/en_bg.tsv.gz" "bgmtts2/data/vocab.txt" -d "$TMP/whl"
  check "$TMP/whl/en_bg.tsv.gz" "$EN_SHA"
  check "$TMP/whl/vocab.txt" "$VOC_SHA"
  mv "$TMP/whl/en_bg.tsv.gz" g2p/ && mv "$TMP/whl/vocab.txt" stress/
fi
# ORT runtime (Apache-2.0)
fetch vendor/ort-1.20.1/ort.wasm.min.mjs "$UNPKG/ort.wasm.min.mjs" f53ed4792e758e7232f779d479eb8931b97ff3ab2e3b9a33ee00d1251ffdaad6
fetch vendor/ort-1.20.1/ort-wasm-simd-threaded.wasm "$UNPKG/ort-wasm-simd-threaded.wasm" 207d02be4591c156b0a98f024f3d58005b5b04c92274d759fb390338c63559ea
fetch vendor/ort-1.20.1/ort-wasm-simd-threaded.mjs "$UNPKG/ort-wasm-simd-threaded.mjs" 745eb7c0ce6f18a6aa521971b2877babc7ffb27eecb58ab3bc6e5ef4692672e8
echo "assets ready in $DIR"
