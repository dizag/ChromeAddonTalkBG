// Същият порт „разпознаване“, но load() първо изчаква тече ли вече предварително сваляне — за да не
// се тегли едно и също два пъти. Ако то се провали, истинското зареждане опитва само и съобщава грешката.
export class EngineAfterDownload {
  #engine; #download; #turn = null;
  onEvent = () => {};

  constructor(engine, download) {
    this.#engine = engine; this.#download = download;
    engine.onEvent = event => this.onEvent(event);
  }
  async load() {
    const turn = this.#turn = {};
    if (this.#download.pending) {
      const tell = loadedBytes => { if (this.#turn === turn) this.onEvent({ type: "progress", loadedBytes }); };
      const unwatch = this.#download.watch(tell);
      tell(this.#download.loadedBytes);
      await this.#download.pending;
      unwatch();
      if (this.#turn !== turn) return;
    }
    this.#engine.load();
  }
  accept(samples, rate) { this.#engine.accept(samples, rate); }
  finish() { this.#engine.finish(); }
  dispose() { this.#turn = null; this.#engine.dispose(); }
}
