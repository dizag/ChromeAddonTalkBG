// Segmenter port: accept(samples, rate), current(), takeFinished() -> phrases, finish() -> phrases.
import { withFiles } from "./sherpa-runtime.js";

const MODEL_PATH = "/segmenter.onnx";
const LEAD_IN = new Float32Array(8000); // 0.5 s of silence at 16 kHz

export class SherpaSegmenter {
  constructor(module, modelBytes, silenceSeconds) {
    this.vad = withFiles(module, [{ path: MODEL_PATH, bytes: modelBytes }], () =>
      globalThis.SherpaOnnx.createVad(module, {
        sileroVad: {
          model: MODEL_PATH,
          threshold: 0.5,
          minSilenceDuration: silenceSeconds,
          minSpeechDuration: 0.25,
          maxSpeechDuration: 20,
          windowSize: 512,
        },
        sampleRate: 16000,
        numThreads: 1,
        provider: "cpu",
        bufferSizeInSeconds: 60,
      }));
    this.#openStream();
  }

  accept(samples, sampleRate) {
    this.stream.acceptWaveform(sampleRate, samples);
    while (this.vad.isReady(this.stream)) this.vad.process(this.stream);
  }

  /** Ends the sound and returns the phrases that were still open. */
  finish() {
    this.vad.flush(this.stream);
    const phrases = this.takeFinished();
    // A flushed stream ignores new sound, so the next session gets its own.
    this.stream.free();
    this.#openStream();
    return phrases;
  }

  /** The phrase being spoken now, or null during silence. */
  current() {
    if (!this.vad.isDetected(this.stream)) return null;
    return this.vad.currentSegment(this.stream).samples;
  }

  takeFinished() {
    const phrases = [];
    while (!this.vad.isEmpty(this.stream)) {
      phrases.push(this.vad.front(this.stream).samples);
      this.vad.pop(this.stream);
    }
    return phrases;
  }

  #openStream() {
    this.stream = this.vad.createStream();
    // Without silence before it, a first word spoken at once gets cut off.
    this.accept(LEAD_IN, 16000);
  }
}
