// AudioSource port: start(onSamples) resolves once running, stop() ends it.
// onSamples receives (Float32Array mono, sampleRate).

export class MicrophoneSource {
  async start(onSamples) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new DOMException("no getUserMedia", "UnsupportedError");
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    try {
      this.context = new AudioContext();
      await this.context.audioWorklet.addModule(new URL("./capture-worklet.js", import.meta.url));
      await this.context.resume();
      const input = this.context.createMediaStreamSource(this.stream);
      const capture = new AudioWorkletNode(this.context, "capture", { channelCount: 1, channelCountMode: "explicit" });
      capture.port.onmessage = ({ data }) => onSamples(data, this.context.sampleRate);
      // The node writes silence; the connection only keeps every browser processing it.
      input.connect(capture).connect(this.context.destination);
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  async stop() {
    this.stream?.getTracks().forEach((track) => track.stop());
    if (this.context && this.context.state !== "closed") await this.context.close();
    this.stream = this.context = null;
  }
}
