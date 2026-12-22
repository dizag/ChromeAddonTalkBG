// Starts the unmodified sherpa-onnx WebAssembly build inside a classic worker.
const SCRIPTS = [
  "sherpa-onnx-online-stream.js",
  "sherpa-onnx-vad.js",
  "sherpa-onnx-asr.js",
  "sherpa-onnx-wasm-main-vad-asr.js",
];
const FOLDER = "vendor/sherpa-onnx-2.0.4/";

/** Всичко, което startSherpa ще поиска от мрежата. */
export const RUNTIME = { urls: [...SCRIPTS, "sherpa-onnx-wasm-main-vad-asr.wasm"].map(name => FOLDER + name) };

export function startSherpa(baseUrl) {
  const address = (name) => new URL(FOLDER + name, baseUrl).href;
  return new Promise((resolve, reject) => {
    const module = {
      locateFile: (name) => address(name),
      // The build expects its own demo model here. We hand it nothing and mount ours.
      getPreloadedPackage: () => new ArrayBuffer(0),
      onRuntimeInitialized: () => resolve(module),
      onAbort: (reason) => reject(new Error(`WebAssembly спря: ${reason}`)),
      print: () => {},
      printErr: (line) => console.debug(line),
    };
    globalThis.Module = module;
    importScripts(...SCRIPTS.map(address));
  });
}

/** Makes files visible to native code only while `use` runs, then frees them. */
export function withFiles(module, files, use) {
  for (const { path, bytes } of files) {
    module.FS_createDataFile(path, null, bytes, true, true, true);
  }
  try {
    return use();
  } finally {
    for (const { path } of files) module.FS_unlink(path);
  }
}
