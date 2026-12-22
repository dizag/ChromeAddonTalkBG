# NOTICE — трети страни и произход на компонентите

## Собствена разработка (MIT, това repo)

- `extension/script.js` — анализ на български диалози и говорители.
- `extension/reader.js|html|css`, `content.js|css`, `background.js` — UI и
  пренос на текста.
- `test_script.js`, `test_e2e.js`, `test_e2e2.js` — тестове.

## Преработени от публичното демо bg-reader.com / bgmtts2

`extension/js/worker.js`, `extension/js/g2p/*`, `extension/js/stress.js`,
`extension/models/*`, `extension/stress/*`, `demo-js/` — производни на
публичното демо и моделите на bgmtts2 (авторско право: **Mony Dochev**,
HF акаунт monydochev — точно по LICENSE файла в HF repo-то):

- Модел и пакет: https://huggingface.co/monydochev/bgmtts2 — **MIT**
  („free for any use, including commercial, as long as the copyright notice
  is kept“).
- Демото на четеца: https://bg-reader.com — същият модел и същите данни.
- Моделът за ударения (`stress/small.onnx`) идва от същото repo (MIT).
- G2P данните (`en_bg.tsv.gz`, `acronyms.json`, `num_stress.json`) идват от
  същото repo/демо (MIT); езиковата статистика е изградена върху уеб текст
  HPLT 3.0 (данните на HPLT са с отворен лиценз — при преразпределение на
  моделите провери актуалните условия на HPLT).
- Базираните на `google/embeddinggemma-2` слоеве (само в STT-експеримента,
  не в разширението) носят Apache-2.0 бележка от оригинала.

## Диктуване (само в уеб приложението)

- `web/dictation/models/{encoder,decoder,joiner}.*`, `tokens.txt`, `bpe.vocab` — bulgarian-asr-zipformer,
  автор **preslaff**, **Apache-2.0** — https://huggingface.co/preslaff/bulgarian-asr-zipformer (версия 8d2f8f4f).
  Промени: файловете са преименувани, големият encoder е разделен на три части, `bpe.vocab` е извлечен от `bpe.model`.
- `web/dictation/models/silero_vad.onnx` — Silero VAD, © Silero Team, **MIT** — https://github.com/snakers4/silero-vad

## Библиотеки

- `extension/vendor/ort-1.20.1/*` — ONNX Runtime Web 1.20.1, © Microsoft,
  **Apache-2.0** — https://github.com/microsoft/onnxruntime
- `web/dictation/vendor/sherpa-onnx-2.0.4/*` — sherpa-onnx 2.0.4 (WebAssembly), © k2-fsa / Xiaomi Corporation,
  **Apache-2.0** — https://github.com/k2-fsa/sherpa-onnx; вътре е и ONNX Runtime (© Microsoft, MIT).
- `puppeteer-core`, `playwright-core` (dev, за тестове) — Apache-2.0.

## Липсващо / за проверка при преразпределение

При публикуване на инсталационен пакет (zip, .crx, releases) провери:
1. Да има копие на MIT бележката за bgmtts2 (от README-то на HF repo-то).
2. Произходa на `g2p/en_bg.tsv.gz` — ако произходът не е само bgmtts2,
   поисквай писмено потвърждение преди търговска употреба.
3. Условието „copyright notice kept“ е изпълнено с този файл + `LICENSE`.
