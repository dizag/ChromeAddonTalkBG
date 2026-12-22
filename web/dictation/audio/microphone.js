// Порт „микрофон“ за диктуването.
import { MicrophoneSource } from "./microphone-source.js";

export const microphone = {
  /** Пита за разрешение и веднага освобождава микрофона. */
  async requestAccess() {
    const probe = new MicrophoneSource();
    await probe.start(() => {});
    await probe.stop();
  },
  createSource: () => new MicrophoneSource(),
};
