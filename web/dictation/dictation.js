// Диктуване на една фраза: start() / stop() / cancel() и събития навън. Не знае нищо за страницата,
// за търсенето или за четенето на глас — вижда само портовете „микрофон“ и „разпознаване“.
//   microphone: { requestAccess(), createSource() → { start(onSamples), stop() } }
//   engine:     виж speech/speech-engine.js
//   emit:       { type: "phase", phase } · { type: "progress", loadedBytes } · { type: "speaking", speaking }
//               { type: "text", text } · { type: "end", text } · { type: "error", error }
// phase: idle → access → loading → listening → finishing → idle
export class Dictation {
  #microphone; #engine; #timing; #emit;
  #phase = "idle"; #ready = false; #run = null; #source = null;
  #text = ""; #draft = ""; #loading = null; #timers = {};

  constructor({ microphone, engine, timing, emit }) {
    this.#microphone = microphone; this.#engine = engine; this.#timing = timing; this.#emit = emit;
    engine.onEvent = event => this.#on[event.type]?.(event);
  }

  get active() { return this.#phase !== "idle"; }
  /** Моделът е в паметта и следващото начало е веднага. */
  get loaded() { return this.#ready; }

  async start() {
    if (this.active) return;
    const run = this.#run = {};
    const gone = () => this.#run !== run;
    this.#clear("idle");
    this.#text = this.#draft = "";
    try {
      // първо разрешението: отказът да се разбере преди да са свалени десетки мегабайти
      this.#enter("access");
      if (!this.#ready) {
        await this.#microphone.requestAccess();
        if (gone()) return;
        this.#enter("loading");
        await this.#load();
        if (gone()) return;
      }
      const source = this.#microphone.createSource();
      await source.start((samples, rate) => { if (this.#source === source) this.#engine.accept(samples, rate); });
      if (gone()) { source.stop(); return; }
      this.#source = source;
      this.#enter("listening");
      this.#after("silence", this.#timing.silenceMs, () => this.stop());
      this.#after("longest", this.#timing.longestMs, () => this.stop());
    } catch (error) { if (!gone()) this.#fail(error); }
  }

  /** Спира веднага. Казаното дотук идва с „end“; по време на зареждане просто се отказва. */
  stop() {
    if (this.#phase === "listening") {
      this.#closeSource();
      this.#enter("finishing");
      this.#engine.finish();
    } else if (this.#phase !== "finishing") this.cancel();
  }

  /** Отказва се без резултат и връща паметта. */
  cancel() {
    if (this.active) this.#reset();
  }

  /** Край на обекта: спира всичко и връща паметта. */
  dispose() { this.#reset(); }

  #on = {
    progress: event => this.#emit(event),
    ready: () => { this.#ready = true; this.#loading?.resolve(); },
    speaking: event => {
      if (this.#phase !== "listening") return;
      if (event.speaking) this.#clear("silence");
      else this.#after("silence", this.#timing.silenceMs, () => this.stop());
      this.#emit(event);
    },
    partial: ({ text }) => { this.#draft = text; this.#show(text); },
    phrase: ({ text }) => {
      if (!text) return; // кашлица или шум — слушаме нататък
      this.#text = [this.#text, text].filter(Boolean).join(" ");
      this.#show("");
      if (this.#phase === "listening") this.stop(); // първата пауза е краят
    },
    finished: () => {
      if (this.#phase !== "finishing") return;
      const text = this.#text || this.#draft;
      this.#enter("idle");
      this.#after("idle", this.#timing.idleMs, () => this.#unload());
      this.#emit({ type: "end", text });
    },
    error: event => {
      const error = Object.assign(new Error(event.message), { name: event.name || "Error" });
      if (this.#phase === "loading") this.#loading.reject(error);
      else this.#fail(error);
    },
  };

  #load() {
    return new Promise((resolve, reject) => { this.#loading = { resolve, reject }; this.#engine.load(); });
  }
  #show(draft) {
    if (this.active) this.#emit({ type: "text", text: [this.#text, draft].filter(Boolean).join(" ") });
  }
  #fail(error) { this.#reset(); this.#emit({ type: "error", error }); }
  #reset() {
    this.#run = null;
    this.#closeSource();
    this.#unload();
    this.#enter("idle");
  }
  #closeSource() {
    this.#clear("silence"); this.#clear("longest");
    this.#source?.stop();
    this.#source = null;
  }
  #unload() { this.#clear("idle"); this.#ready = false; this.#loading = null; this.#engine.dispose(); }
  #enter(phase) {
    if (phase === this.#phase) return;
    this.#phase = phase;
    this.#emit({ type: "phase", phase });
  }
  #after(name, ms, act) { this.#clear(name); this.#timers[name] = setTimeout(act, ms); }
  #clear(name) { clearTimeout(this.#timers[name]); }
}
