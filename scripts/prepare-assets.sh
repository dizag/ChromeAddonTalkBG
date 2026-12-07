#!/usr/bin/env bash
# Изтегля моделните тежести за extension/ от първоизточниците (всички отворени:
# MIT за моделите/данните, Apache-2.0 за ORT — виж NOTICE.md).
# Употреба: scripts/prepare-assets.sh [targetDir]   (default: ../extension)
set -euo pipefail
DIR="${1:-$(cd "$(dirname "$0")/.." && pwd)/extension}"
cd "$DIR"
fetch() { # fetch <dest> <url> [expectedBytes]
  local dest="$1" url="$2" want="${3:-}"
  [ -f "$dest" ] && return 0
  mkdir -p "$(dirname "$dest")"
  echo "downloading $dest"
  curl -fL --retry 2 -o "$dest.tmp" "$url"
  if [ -n "$want" ]; then
    local got; got=$(wc -c <"$dest.tmp" | tr -d ' ')
    [ "$got" = "$want" ] || { echo "SIZE MISMATCH $dest: $got != $want"; rm -f "$dest.tmp"; exit 1; }
  fi
  mv "$dest.tmp" "$dest"
}
HF=https://huggingface.co/monydochev/bgmtts2/resolve/main
UNPKG=https://unpkg.com/onnxruntime-web@1.20.1/dist
# бърз модел (bgmtts2q)
fetch models/bgmtts2q/text.fp16.onnx "$HF/text.fp16.onnx" 3924432
fetch models/bgmtts2q/decoder.mix.onnx "$HF/decoder.mix.onnx" 10930184
# качествен модел (bgmtts2); decoder-ът се зарежда на две части
fetch models/bgmtts2/text.onnx "$HF/text.onnx" 7832219
if [ ! -f models/bgmtts2/decoder.onnx.part00 ]; then
  echo "downloading models/bgmtts2/decoder.onnx (split in 2 parts)"
  curl -fL --retry 2 -o models/bgmtts2/decoder.onnx.tmp "$HF/decoder.onnx"
  ( cd models/bgmtts2 && split -b 18600000 decoder.onnx.tmp part && \
    mv partaa decoder.onnx.part00 && mv partab decoder.onnx.part01 ) || rm -f decoder.onnx.tmp
  rm -f models/bgmtts2/decoder.onnx.tmp
fi
# модел за ударения
fetch stress/small.onnx.part00 "$HF/stress_small.onnx" 18430612
# G2P данни от python пакета (същите файлове, MIT)
if [ ! -f g2p/en_bg.tsv.gz ] || [ ! -f stress/vocab.txt ]; then
  echo "downloading bgmtts2 package (for en_bg.tsv.gz + vocab.txt)"
  curl -fL --retry 2 -o /tmp/bgmtts2.whl "$HF/bgmtts2-0.4.1-py3-none-any.whl"
  mkdir -p g2p stress
  unzip -joq /tmp/bgmtts2.whl "bgmtts2/data/en_bg.tsv.gz" "bgmtts2/data/vocab.txt" -d /tmp/bgt && \
    mv /tmp/bgt/en_bg.tsv.gz g2p/ && mv /tmp/bgt/vocab.txt stress/
  rm -rf /tmp/bgt /tmp/bgmtts2.whl
fi
# ORT runtime (Apache-2.0)
fetch vendor/ort-1.20.1/ort.wasm.min.mjs "$UNPKG/ort.wasm.min.mjs"
fetch vendor/ort-1.20.1/ort-wasm-simd-threaded.wasm "$UNPKG/ort-wasm-simd-threaded.wasm"
fetch vendor/ort-1.20.1/ort-wasm-simd-threaded.mjs "$UNPKG/ort-wasm-simd-threaded.mjs"
echo "assets ready in $DIR"
