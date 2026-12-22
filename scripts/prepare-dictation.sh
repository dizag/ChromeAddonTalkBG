#!/usr/bin/env bash
# Изтегля двата модела за диктуване и програмата, която ги изпълнява, в web/dictation/ (само за уеб приложението).
# Лицензи: виж NOTICE.md. Първо от GitHub Release на проекта (assets-v1); моделите имат и резервен източник (HuggingFace).
# Употреба: scripts/prepare-dictation.sh [targetDir]   (default: ../web/dictation)
set -euo pipefail
LIB="$(cd "$(dirname "$0")" && pwd)/assets-lib.sh"
DIR="${1:-$(cd "$(dirname "$0")/.." && pwd)/web/dictation}"
mkdir -p "$DIR"
cd "$DIR"
. "$LIB"
HF=https://huggingface.co/preslaff/bulgarian-asr-zipformer/resolve/8d2f8f4f159918a27b33c430e4fa83b10c705c28
model() { # model <file> <име в HuggingFace или ""> <sha256>
  fetch "models/$1" "dictation-$1" "${2:+$HF/$2}" "$3"
}
# малък модел
model encoder.int8.onnx encoder-epoch-40-avg-8.int8.onnx 60f331e122d6ed3b5845e151a608eee8e94bf12f0bd86130007b4a482221b7cc
model decoder.int8.onnx decoder-epoch-40-avg-8.int8.onnx 6b5af659e54db0b1b42d046c8255ad9e7c0e13dc7a9eccd4a38e9eb9a4f69a85
model joiner.int8.onnx joiner-epoch-40-avg-8.int8.onnx a9c0f45365455b236e67cf29e5a53231c035700a22551212f930f1ff2ea0c8ab
# голям модел; encoder-ът е на три части — GitHub Pages и git не приемат файл над 100 MB
model decoder.fp32.onnx decoder-epoch-40-avg-8.onnx 2961312bc16ddd826d880cc911332fdc00fd873874820baba9c1835f8954f966
model joiner.fp32.onnx joiner-epoch-40-avg-8.onnx d0141182bfbb66836274b118561e646f5f27212d033d6c157df7d0cc3d6a8013
ENC=models/encoder.fp32.onnx
ENC_SHA=4b0b10a09522e7031ebd8667d172400e01b61c48f037cd9d0894be890b9d749c
if [ "$(cat $ENC.part00 $ENC.part01 $ENC.part02 2>/dev/null | sha)" != "$ENC_SHA" ]; then
  echo "downloading $ENC (3 parts)"
  if ! { dl "$TMP/part00" "$GH/dictation-encoder.fp32.onnx.part00" && dl "$TMP/part01" "$GH/dictation-encoder.fp32.onnx.part01" \
      && dl "$TMP/part02" "$GH/dictation-encoder.fp32.onnx.part02" && [ "$(cat "$TMP"/part0[012] | sha)" = "$ENC_SHA" ]; }; then
    echo "  GitHub не стана, тегля от $HF"
    dl "$TMP/encoder" "$HF/encoder-epoch-40-avg-8.onnx"
    check "$TMP/encoder" "$ENC_SHA"
    for i in 0 1 2; do tail -c +$((i * 90000000 + 1)) "$TMP/encoder" | { head -c 90000000; cat >/dev/null; } >"$TMP/part0$i"; done
  fi
  for i in 0 1 2; do mv "$TMP/part0$i" "$ENC.part0$i"; done
fi
# общи: думи, откриване на реч
model tokens.txt tokens.txt 863ff314c172148a74301a4579eda890e1c957ae797ffffafd295473d9f0f3f5
model bpe.vocab "" aea4a677152b0c3585f8534e4abe27a127ccf21758130380d0d8b9b976b209ad
model silero_vad.onnx "" 9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6
# sherpa-onnx (WebAssembly)
sherpa() { fetch "vendor/sherpa-onnx-2.0.4/$1" "$1" "" "$2"; }
sherpa sherpa-onnx-asr.js b95d619a9f857e412c964c1c3184d341f926a6d2afa1879f0bd627dcbd6f62bc
sherpa sherpa-onnx-online-stream.js 2f219beb16223593d38935695fdc1a16afcdc82a1dae3985c62666f413d9848f
sherpa sherpa-onnx-vad.js 9d10fe4987bddfb04b6f00f1205c1fbb6ba3df00bea94b48bfcf20e55b19878a
sherpa sherpa-onnx-wasm-main-vad-asr.js 13d937870158994d10b3ea12db52c946433ce5680f467f1e31c3d1cfe8eff514
sherpa sherpa-onnx-wasm-main-vad-asr.wasm bcdb4f39353785f1848cd8cf4a5cd6ada6cb017ed6a142b442f34d16fe0b32ad
echo "dictation assets ready in $DIR"
