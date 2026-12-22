// Turns a flow of sound into partial and final phrases. Knows only the
// segmenter and recognizer ports, never the engine behind them.
const RATE = 16000;
const PARTIAL_EVERY_MS = 500;

export class SpeechPipeline {
  constructor({ segmenter, recognizer, partials, emit, now = () => performance.now() }) {
    Object.assign(this, { segmenter, recognizer, partials, emit, now });
    this.nextPartialAt = 0;
    this.speaking = false;
  }

  accept(samples, sampleRate) {
    this.segmenter.accept(samples, sampleRate);
    this.#emitPhrases(this.segmenter.takeFinished());
    const current = this.segmenter.current();
    this.#setSpeaking(current !== null);
    if (current && this.partials) this.#emitPartial(current);
  }

  finish() {
    this.#emitPhrases(this.segmenter.finish());
    this.#setSpeaking(false);
  }

  #emitPhrases(phrases) {
    for (const samples of phrases) {
      this.emit({ type: "phrase", ...this.#recognize(samples) });
    }
  }

  #emitPartial(samples) {
    if (this.now() < this.nextPartialAt) return;
    const result = this.#recognize(samples);
    // On a slow device drafts get rarer, so they never delay the final text.
    this.nextPartialAt = this.now() + Math.max(PARTIAL_EVERY_MS, 2 * result.decodeMs);
    this.emit({ type: "partial", text: result.text });
  }

  #recognize(samples) {
    const begun = this.now();
    const text = this.recognizer.recognize(samples);
    return { text, seconds: samples.length / RATE, decodeMs: this.now() - begun };
  }

  #setSpeaking(speaking) {
    if (speaking === this.speaking) return;
    this.speaking = speaking;
    this.emit({ type: "speaking", speaking });
  }
}
