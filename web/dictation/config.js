// Единственото място, което знае кои модели има, къде са файловете им и какви са настройките по подразбиране.
// ?v= е версията на модела: по нея service worker-ът ги пази и сменя старите с новите.
import { AUTHORS } from "./authors.js";

const VERSION = "8d2f8f4f";
const file = (name, bytes, path, parts = 0) => ({
  path, bytes,
  urls: (parts ? Array.from({ length: parts }, (_, i) => `${name}.part0${i}`) : [name]).map(n => `models/${n}?v=${VERSION}`),
});
const WORDS = [file("tokens.txt", 7119, "/model-tokens.txt"), file("bpe.vocab", 9640, "/bpe.vocab")];

export const SEGMENTER = file("silero_vad.onnx", 643854, "/segmenter.onnx");

// megabytes = всичко, което се сваля първия път (моделът + програмата за разпознаване), закръглено нагоре
export const MODELS = [
  {
    id: "small", name: "малък модел", megabytes: 80,
    files: [
      file("encoder.int8.onnx", 72828389, "/encoder.onnx"),
      file("decoder.int8.onnx", 540689, "/decoder.onnx"),
      file("joiner.int8.onnx", 259417, "/joiner.onnx"),
      ...WORDS,
    ],
  },
  {
    id: "large", name: "голям модел", megabytes: 280,
    files: [
      file("encoder.fp32.onnx", 263107048, "/encoder.onnx", 3), // GitHub не приема файл над 100 MB
      file("decoder.fp32.onnx", 2093080, "/decoder.onnx"),
      file("joiner.fp32.onnx", 1026462, "/joiner.onnx"),
      ...WORDS,
    ],
  },
];

export const RECOGNITION = { silenceSeconds: 0.8, hotwords: AUTHORS.join("\n"), hotwordsScore: 2 };
export const TIMING = { silenceMs: 8000, longestMs: 20000, idleMs: 30000 };
