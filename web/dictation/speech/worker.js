// Classic worker (sherpa-onnx needs importScripts). Wires the parts together.
let pipeline;

const handlers = {
  async load({ baseUrl, files, segmenter, settings }) {
    const [{ FileLoader }, { startSherpa }, { SherpaRecognizer }, { SherpaSegmenter }, { SpeechPipeline }] =
      await Promise.all([
        import("./file-loader.js"),
        import("./sherpa-runtime.js"),
        import("./sherpa-recognizer.js"),
        import("./sherpa-segmenter.js"),
        import("./speech-pipeline.js"),
      ]);
    const begun = performance.now();
    const loader = new FileLoader(baseUrl);
    let loaded = 0;
    const onBytes = (count) => postMessage({ type: "progress", loadedBytes: (loaded += count) });
    const [module, segmenterBytes, ...loadedFiles] = await Promise.all([
      startSherpa(baseUrl),
      loader.read(segmenter, onBytes),
      ...files.map(async (file) => ({ path: file.path, bytes: await loader.read(file, onBytes) })),
    ]);
    postMessage({ type: "preparing" });
    const recognizer = new SherpaRecognizer(module, loadedFiles, settings);
    const phrases = new SherpaSegmenter(module, segmenterBytes, settings.silenceSeconds);
    pipeline = new SpeechPipeline({
      segmenter: phrases, recognizer, partials: settings.partials, emit: (event) => postMessage(event),
    });
    postMessage({ type: "ready", loadMs: performance.now() - begun });
  },
  audio({ samples, sampleRate }) {
    pipeline?.accept(samples, sampleRate);
  },
  finish() {
    pipeline?.finish();
    postMessage({ type: "finished" });
  },
};

onmessage = async ({ data }) => {
  try {
    await handlers[data.type](data);
  } catch (error) {
    postMessage({ type: "error", name: error?.name, message: error?.message ?? String(error) });
  }
};
