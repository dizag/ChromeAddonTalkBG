// Порт „разпознаване“: load / accept / finish / dispose; събития: progress, preparing, ready, speaking,
// partial, phrase, finished, error. Работи в отделна нишка; dispose() връща цялата памет на модела.
export class SpeechEngine {
  constructor(request) { this.request = request; this.onEvent = () => {}; }

  load() {
    this.dispose();
    const worker = this.worker = new Worker(new URL("./worker.js", import.meta.url));
    const emit = event => { if (this.worker === worker) this.onEvent(event); }; // спрян worker вече не говори
    worker.onmessage = ({ data }) => emit(data);
    worker.onerror = e => emit({ type: "error", message: e.message || "Разпознаването спря." });
    worker.postMessage({ type: "load", ...this.request });
  }

  accept(samples, sampleRate) { this.worker?.postMessage({ type: "audio", samples, sampleRate }, [samples.buffer]); }
  finish() { this.worker?.postMessage({ type: "finish" }); }
  dispose() { this.worker?.terminate(); this.worker = null; }
}
