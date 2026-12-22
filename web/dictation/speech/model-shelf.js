// Отговаря на един въпрос: свален ли е вече моделът в браузъра.
export async function isStored(files, baseUrl) {
  try {
    const hits = await Promise.all(files.flatMap(f => f.urls).map(u => caches.match(new URL(u, baseUrl))));
    return hits.every(Boolean);
  } catch { return false; } // без Cache API (частен режим) — всеки път се сваля
}
