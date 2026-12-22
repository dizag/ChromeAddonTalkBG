// Recognizer port: recognize(samples16k) -> text.
import { withFiles } from "./sherpa-runtime.js";

const HOTWORDS_PATH = "/hotwords.txt";

export class SherpaRecognizer {
  constructor(module, files, { hotwords = "", hotwordsScore = 2 } = {}) {
    const words = hotwords.split(/[\n,]/).map((w) => w.trim().toLowerCase()).filter(Boolean);
    const extra = words.length
      ? [{ path: HOTWORDS_PATH, bytes: new TextEncoder().encode(words.join("\n") + "\n") }]
      : [];
    this.native = withFiles(module, [...files, ...extra], () =>
      new globalThis.SherpaOnnx.OfflineRecognizer(
        {
          modelConfig: {
            transducer: { encoder: "/encoder.onnx", decoder: "/decoder.onnx", joiner: "/joiner.onnx" },
            tokens: "/model-tokens.txt",
            modelType: "transducer",
            modelingUnit: "bpe",
            bpeVocab: "/bpe.vocab",
            numThreads: 1,
          },
          decodingMethod: "modified_beam_search",
          maxActivePaths: 4,
          hotwordsFile: words.length ? HOTWORDS_PATH : "",
          hotwordsScore,
        },
        module,
      ));
  }

  recognize(samples) {
    const stream = this.native.createStream();
    try {
      stream.acceptWaveform(16000, samples);
      this.native.decode(stream);
      return this.native.getResult(stream).text.trim();
    } finally {
      stream.free();
    }
  }
}
