// Collects microphone samples into blocks and posts them to the main thread.
const BLOCK = 2048;

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(BLOCK);
    this.used = 0;
  }

  process([input]) {
    const channel = input[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.block[this.used++] = sample;
      if (this.used === BLOCK) {
        this.port.postMessage(this.block, [this.block.buffer]);
        this.block = new Float32Array(BLOCK);
        this.used = 0;
      }
    }
    return true;
  }
}

registerProcessor("capture", CaptureProcessor);
