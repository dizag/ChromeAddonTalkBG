// Сваля файловете предварително, докато човекът прави друго. Самото пазене е работа на service worker-а
// (web/sw.js): тук файловете само минават през него и не остават в паметта. Без него няма къде да се
// запазят, затова и не се тегли. Незавършеното сваляне продължава от следващия несвален файл при ново отваряне.
import { isStored } from "./model-shelf.js";

export class BackgroundDownload {
  #baseUrl; #stop = null; #listeners = new Set();
  /** Обещание, докато се сваля (винаги успява, дори свалянето да се провали); иначе null. */
  pending = null;
  loadedBytes = 0;

  constructor(baseUrl) { this.#baseUrl = baseUrl; }

  /** files се броят в loadedBytes; extras (програмата за разпознаване) — не. */
  start(files, extras = []) {
    this.cancel();
    const stop = this.#stop = new AbortController();
    const pending = this.pending = this.#run(files, extras, stop.signal).catch(() => {}).then(() => {
      if (this.pending === pending) this.pending = null;
    });
  }
  cancel() { this.#stop?.abort(); this.#stop = null; this.pending = null; this.loadedBytes = 0; }

  /** Вика listener при напредък; връща функция за отписване. */
  watch(listener) { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }

  async #run(files, extras, signal) {
    if (!await isStored([...files, ...extras], this.#baseUrl)) {
      for (const file of files) await this.#pass(file, signal, true);
      for (const file of extras) await this.#pass(file, signal, false);
    }
  }
  async #pass(file, signal, counted) {
    for (const url of file.urls) {
      const response = await fetch(new URL(url, this.#baseUrl), { signal, priority: "low" });
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!counted || signal.aborted) continue;
        this.loadedBytes += value.length;
        for (const listener of this.#listeners) listener(this.loadedBytes);
      }
    }
    // записът в кеша свършва малко след последния байт
    for (let i = 0; i < 40 && !signal.aborted && !await isStored([file], this.#baseUrl); i++) await new Promise(r => setTimeout(r, 50));
  }
}
