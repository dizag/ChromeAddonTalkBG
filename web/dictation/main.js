// Единственото място, където диктуването се среща със страницата: полето за търсене на книги,
// настройките и четенето на глас. Зарежда се само в уеб приложението (scripts/build-web.js).
import { MODELS, RECOGNITION, SEGMENTER, TIMING } from "./config.js";
import { microphone } from "./audio/microphone.js";
import { Dictation } from "./dictation.js";
import { quietAllowed, rightMoment } from "./right-moment.js";
import { BackgroundDownload } from "./speech/background-download.js";
import { EngineAfterDownload } from "./speech/engine-after-download.js";
import { isStored } from "./speech/model-shelf.js";
import { RUNTIME } from "./speech/sherpa-runtime.js";
import { SpeechEngine } from "./speech/speech-engine.js";
import { describeError } from "./ui/error-text.js";
import { MicButton } from "./ui/mic-button.js";
import { ModelSetting } from "./ui/model-setting.js";
import { StatusLine } from "./ui/status-line.js";

const BASE = new URL("./", import.meta.url).href;
const form = document.getElementById("cb"), field = document.getElementById("cb-q");

const filesOf = model => [SEGMENTER, ...model.files];

if (!form.hidden) connect(); // без търсене в chitanka няма какво да се диктува

function connect() {
  const button = new MicButton(press), status = new StatusLine();
  const setting = new ModelSetting(MODELS, changeModel);
  const background = new BackgroundDownload(BASE);
  let dictation = null, model = null, downloading = false;

  field.after(button.element);
  field.closest(".cb-row").after(status.element);
  document.getElementById("settings").append(setting.element);

  const phases = {
    idle() { button.show("idle"); status.show(""); },
    access() { button.show("busy"); status.show("Чакам микрофона…"); },
    loading() { button.show("busy"); showLoading(0); },
    listening() { button.show("listening"); status.show("Слушам — кажи автор или заглавие."); },
    finishing() { button.show("busy"); status.show("Разпознавам…"); },
  };
  const on = {
    phase: ({ phase }) => phases[phase](),
    progress: ({ loadedBytes }) => showLoading(loadedBytes),
    speaking: ({ speaking }) => button.show(speaking ? "speaking" : "listening"),
    text: ({ text }) => write(text),
    end({ text }) {
      if (!text) { status.show("Не чух нищо. Натисни микрофона и опитай пак."); return; }
      write(text);
      form.requestSubmit();
    },
    error: ({ error }) => status.show(describeError(error), { error: true }),
  };

  function showLoading(bytes) {
    const total = filesOf(model).reduce((sum, f) => sum + f.bytes, 0);
    if (downloading) status.show(`Свалям модела за реч (${model.megabytes} MB)…`, { progress: bytes / total });
    else status.show("Подготвям…");
  }
  function write(text) { field.value = text.slice(0, field.maxLength); }

  function changeModel() {
    dictation?.dispose();
    dictation = null;
    status.show("");
    background.cancel();
    prepare();
  }
  // моделът се сваля тихо, за да е готов, когато човекът натисне микрофона
  async function prepare() {
    if (!quietAllowed) return;
    const { model } = setting;
    await rightMoment;
    if (model === setting.model && !background.pending && !dictation?.active) background.start(filesOf(model), [RUNTIME]);
  }
  async function press() {
    if (dictation?.active) { dictation.stop(); return; }
    model = setting.model;
    downloading = !(dictation?.loaded || await isStored([...filesOf(model), RUNTIME], BASE));
    if (!downloading || quietAllowed) { listen(); return; }
    status.ask(`За диктуване се сваля модел за реч, ${model.megabytes} MB, само веднъж. Гласът ти остава на това устройство.`, [
      { label: "Свали и диктувай", act: listen },
      { label: "Не сега", act: () => { status.show(""); button.element.focus({ preventScroll: true }); } },
    ]);
  }
  function listen() {
    document.dispatchEvent(new CustomEvent("tralala:hush")); // микрофонът не бива да чува четенето
    dictation ??= new Dictation({
      microphone, timing: TIMING, emit: event => on[event.type]?.(event),
      engine: new EngineAfterDownload(
        new SpeechEngine({ baseUrl: BASE, files: model.files, segmenter: SEGMENTER, settings: { partials: true, ...RECOGNITION } }),
        background,
      ),
    });
    dictation.start();
  }

  prepare();

  // човекът се зае с друго: пише, търси, пуска четенето, излиза от екрана — микрофонът се затваря
  const cancel = () => dictation?.cancel();
  field.addEventListener("input", cancel);
  form.addEventListener("submit", cancel);
  // capture: преди бутоните да са си свършили работата — въпросът се маха от страницата още при натискането
  form.addEventListener("click", e => { if (!e.target.closest(".dct-mic, .dct-status, #cb-q")) cancel(); }, true);
  document.addEventListener("tralala:reading", cancel);
  document.addEventListener("visibilitychange", () => { if (document.hidden) cancel(); });
  new ResizeObserver(() => { if (!button.element.offsetWidth) cancel(); }).observe(button.element);
}
