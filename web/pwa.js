// Тралала — уеб приложение: offline кеш, бутон „Инсталирай“, подсказка за iPhone, отваряне на файлове от системата.
(() => {
  if ("serviceWorker" in navigator) {
    addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
  const btn = document.getElementById("install"), hint = document.getElementById("ios-hint");
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  let deferred = null;
  addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferred = e; btn.classList.add("show"); });
  addEventListener("appinstalled", () => { btn.classList.remove("show"); deferred = null; });
  btn.addEventListener("click", async () => {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice.catch(() => {});
    deferred = null; btn.classList.remove("show");
  });
  // iPhone/iPad: Safari няма бутон за инсталиране — показваме как става ръчно
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios && !standalone && !localStorage.getItem("ios-hint-closed")) {
    hint.classList.add("show");
    document.getElementById("ios-hint-x").addEventListener("click", () => { hint.classList.remove("show"); localStorage.setItem("ios-hint-closed", "1"); });
  }
  // „Отвори с…“ на десктоп (Chrome/Edge, инсталирано приложение)
  if ("launchQueue" in window) {
    launchQueue.setConsumer(async p => {
      if (!p.files || !p.files.length) return;
      const f = await p.files[0].getFile();
      const input = document.getElementById("file"), dt = new DataTransfer();
      dt.items.add(f); input.files = dt.files; input.dispatchEvent(new Event("change"));
    });
  }
})();
