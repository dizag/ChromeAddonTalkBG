# Тралала (glas-bg)

**EN (TL;DR):** Local-first Bulgarian audiobook reader for Chrome. Reads
chapters from chitanka.info (or pasted text) with a local neural TTS
(bgmtts2, MIT). Narrator and characters get different voices via a built-in
dialogue-speaker analyzer. No cloud, no telemetry — text never leaves your
machine. Status: working prototype, tested on macOS + Chrome 120+.

**БГ:** Локален четец на книги с различни гласове. Разпознава репликите
(„— … — каза ястребът") и чете всеки персонаж с различен глас. Един герой =
един глас в цялата книга. Всичко се случва локално, в браузъра ти.

## Инсталация

### 📱 Телефон (Android, iPhone) и компютър — уеб приложение „Тралала“

Отвори **https://dizag.github.io/ChromeAddonTalkBG/**

- **Android (Chrome):** бутон **„⬇ Инсталирай“** горе (или меню ⋮ → „Инсталиране на приложението“).
- **iPhone / iPad (Safari):** **Сподели** → **„Добави към началния екран“**.
- **Windows / Mac / Linux (Chrome, Edge):** бутон **„⬇ Инсталирай“** или иконката ⊕ в адресната лента.

Първото пускане тегли гласовете (~33 MB за бързия модел + ударенията), после
работи и без интернет. Книга:

- **🔎 Търсене:** напиши автор или заглавие → избери произведение или книга →
  чете се направо от chitanka.
- **Споделяне (Android):** в Chrome на страница от chitanka → „Сподели“ → „Тралала“.
- **Файл:** изтеглен от chitanka **EPUB** / **FB2** / **TXT** → 📂.

> chitanka не позволява на други сайтове да четат от нея, затова търсенето
> минава през малък посредник в Cloudflare (`worker/`), който пуска само
> търсене, автор и FB2 на текст/книга и кешира отговорите. Разширението за
> Chrome има право за chitanka.info и търси в нея направо, без посредник.

### 💻 Разширение за Chrome / Edge (компютър) — бутон директно в chitanka

- **Chrome Web Store:** *(линкът ще е тук след одобрението)* → „Добави в Chrome“.
- **Докато чака одобрение:** от [Releases](https://github.com/dizag/ChromeAddonTalkBG/releases)
  изтегли `glas-bg-extension-*.zip` → разархивирай → `chrome://extensions` →
  включи **Developer mode** → **Load unpacked** → избери разархивираната папка.

После отвори глава от chitanka.info: над текста е бутонът **„🔊 Чети с
гласове“**; след края на главата продължава към следващата сама.

### 🛠 За разработчици (от изходния код)

1. `git clone` (моделите ~86 MB са в Git LFS; без LFS — стъпка 2).
2. `scripts/prepare-assets.sh` — проверява SHA-256 на всеки модел и тегли
   липсващите/грешните от GitHub Release `assets-v1` на проекта, а при неуспех
   от Hugging Face/unpkg (изисква `curl`, `unzip`).
3. Разширение: `chrome://extensions` → Developer mode → Load unpacked → `extension/`.
4. Уеб приложение: `node scripts/build-web.js` → `dist/web/`
   (локално: `python3 -m http.server 8765 -d dist/web`).
5. Пакет за магазина: `scripts/package-extension.sh` → `dist/*.zip`.
6. Посредник към chitanka: `cd worker && npx wrangler login && npx wrangler deploy`.
   Полученият адрес (`https://api.bg-read.workers.dev`) се задава като
   GitHub променлива `GLAS_API` (Settings → Secrets and variables → Actions →
   Variables) или локално: `GLAS_API=… node scripts/build-web.js`.
   Локален тест: `npx wrangler dev --port 8790` и `GLAS_API=http://127.0.0.1:8790`.

GitHub Actions (`.github/workflows/build.yml`) прави всичко това при push в
`main` и публикува уеб приложението в GitHub Pages; при таг `v*` качва zip-а
в Releases.

## Какво върши

- Чете глави от chitanka.info с един клик; след края на главата продължава
  автоматично към следващата (ако я намери по номерацията /text/NNN).
- Разпознава говорители по българска диалогова пунктуация и ремарки
  („— … — отвърнала кокошката"); един герой = един глас в цялата книга.
- 5 гласа на bgmtts2: 3 жени, 2 мъже. Разказвачът е с отделен глас.
- Highlight на текущата реплика + авто-скрол; пауза/продължаване оттам,
  където е спряно; ръчни бутони за предишна/следваща глава.
- Отваря книги от файл: .epub, .fb2, .fb2.zip, .txt, .txt.zip (форматите
  за сваляне в chitanka) или поставен текст.
- Локален синтез: текстът не напуска машината. Тежестите са локални файлове
  (в Git LFS или свалени от стъпка 3) — четецът НИКОГА не ги тегли сам.
  Без тях синтезът не работи. Интернет трябва само за зареждане на текстовете
  от chitanka.info.

## Модели и тежест

| Компонент | Размер | Лиценз | Произход |
|---|---|---|---|
| bgmtts2q (бърз TTS, fp16/int8) | ~14 MB | MIT | [HF: monydochev/bgmtts2](https://huggingface.co/monydochev/bgmtts2) |
| bgmtts2 (качествен TTS) | ~43 MB | MIT | там |
| Модел за ударения (small) | ~18 MB | MIT | там (stress_small.onnx) |
| G2P данни (en_bg.tsv.gz, vocab.txt) | ~1 MB | MIT | пакетът bgmtts2 0.4.1 |
| onnxruntime-web 1.20.1 | ~11 MB | Apache-2.0 | Microsoft (unpkg) |

Малките служебни файлове (voices.json, symbols.json, models.json,
num_stress.json, acronyms.json) са обикновени файлове в git-а. Големите са
под LFS; при липса на LFS — `scripts/prepare-assets.sh`. Техническата част
(worker, G2P, ударения) е преработка на публичното демо на bg-reader.com
(MIT) — пълнен произход и атрибуция: `NOTICE.md`. Собствена разработка са:
анализът на говорители (`extension/script.js`), четецът, разпознаването на
глави и тестовете.

## Как работи (накратко)

chitanka страница → content скриптът събира блоковете → service worker-ът
ги пренася в четеца → `script.js` определя говорител на всеки диалог и
назначава глас → `js/worker.js` (ONNX Runtime) срича, поставя ударения и
синтезира по части → аудиото се възпроизвежда с highlight. Пълната
архитектура и честният одит на кода: `docs/ARCHITECTURE.md`.

## Ограничения (честен списък)

- prototype с ниво „работи при мен", не продукт за масов потребител.
- Разпознаването на говорители е евристика: при хаотична авторска
  пунктуация е възможен грешен глас за конкретен говорител.
- Синтезът е с реална скорост или малко по-бърз; на слаб CPU може да
  изостава от възпроизвеждането.
- Автоматичното преминаване към следваща глава работи само за chitanka.info
  и разчита на номерацията /text/NNN.
- Без PDF; без отметки; без памет за прогреса.
- На телефон звукът може да спре при заключен екран (особено iPhone).
- Уеб приложението чете само файлове/поставен текст; автоматичното
  продължаване към следваща глава е само в разширението.

## Тестове

```
node test_script.js   # единични тестове върху фикстури (без браузър)
node test_e2e.js      # пълен цикъл в Chromium (затвори другите Chrome!)
node test_e2e2.js     # истинска страница chitanka.info → четец → изчитане
```

Изисква `npm install` (playwright-core) и Chrome/Chromium. Път до браузъра:
променлива на средата `BGV_CHROME` или стандартните места за macOS/Linux.
Подробности: `docs/TESTING.md`.

## Структура

```
extension/                 # това се зарежда в Chrome (Load unpacked)
  script.js                # анализ на говорители (чист, тества се с node)
  reader.{html,js,css}     # четецът (UI + аудио)
  content.{js,css}         # бутонът в chitanka
  background.js            # service worker (пренася текста до четеца)
  js/worker.js             # TTS engine (от bgmtts2 демо, преработен)
  js/g2p/, js/stress.js    # нормализация, G2P, ударения (от същото демо)
  models/, stress/, vendor/, g2p/   # тежести и данни (LFS/скрипт)
scripts/prepare-assets.sh  # изтегляне на моделите (за не-LFS clone)
test_*.js                  # тестове
docs/                      # документация
```

## Относно правата на книгите

Четецът обработва текст, който вече си отворил. Правата върху текстовете в
chitanka.info принадлежат на авторите/издателствата; използвай го за лични
четива. Не качвай в repo-то копия от текстове.

## Лиценз

Кодът в repo-то: MIT (виж `LICENSE`). Моделите и данните носят собствен
MIT/Apache лиценз с изисквания за атрибуция — виж `NOTICE.md`.

## Дисклеймър

Проектът не е свързан с brain-plus.ai, bg-reader.com или chitanka.info.
