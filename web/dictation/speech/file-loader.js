// Чете файловете на модела от мрежата и слепва разделените на части. Пазенето им е работа само на
// service worker-а (web/sw.js) — тук няма втори кеш, иначе моделът би заемал двойно място.
const failed = message => Object.assign(new Error(message), { name: "DownloadError" });

export class FileLoader {
  constructor(baseUrl) { this.baseUrl = baseUrl; }

  async read({ urls, bytes }, onBytes = () => {}) {
    const all = new Uint8Array(bytes); // размерът е известен: паметта се заема веднъж, без копия
    let at = 0;
    for (const url of urls) {
      const response = await fetch(new URL(url, this.baseUrl)).catch(e => { throw failed(e.message); });
      if (!response.ok) throw failed(`Файлът ${url} не се зареди (${response.status}).`);
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read().catch(e => { throw failed(e.message); });
        if (done) break;
        if (at + value.length > bytes) throw failed(`Файлът ${url} е с друг размер.`);
        all.set(value, at);
        at += value.length;
        onBytes(value.length);
      }
    }
    if (at !== bytes) throw failed(`Файлът ${urls[0]} не се свали докрай.`);
    return all;
  }
}
