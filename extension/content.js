// BG Reader Voices — съдържание: бутон над текстa в chitanka.info
(() => {
  if (!/\/text\/\d+/.test(location.pathname)) return;

  function extractBlocks() {
    const root = document.getElementById("textstart") || document.querySelector(".text-content-main");
    if (!root) return null;
    const blocks = [];
    const kids = root.querySelectorAll("p, h2, h3, h4, blockquote");
    const inert = document.implementation.createHTMLDocument("");
    if (kids.length) {
      for (const el of kids) {
        // <br> вътре в <p> = отделни редове (диалогови реплики понякога са така)
        // клонираме в инертен документ (DOMParser): без изпълнение на onerror/скриптове
        const tmp = inert.importNode(el, true);
        for (const br of tmp.querySelectorAll("br")) br.replaceWith("\n");
        for (const line of (tmp.textContent || "").split("\n")) {
          const t = line.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
          if (t && t.length > 1) blocks.push(t);
        }
      }
    }
    if (!blocks.length) {
      const txt = (root.innerText || "").replace(/\u00a0/g, " ");
      for (const para of txt.split(/\n\s*\n/)) {
        const t = para.replace(/\s+/g, " ").trim();
        if (t.length > 20) blocks.push(t);
      }
    }
    return blocks.length ? blocks : null;
  }

  function start() {
    const blocks = extractBlocks();
    if (!blocks || !blocks.length) {
      alert("Не намерих текст за четене в тази страница.");
      return;
    }
    const total = blocks.reduce((a, b) => a + b.length, 0);
    if (total > 600000) {
      alert("Текстът е много голям (" + total + " знака). Отвори по-малка глава.");
      return;
    }
    chrome.runtime.sendMessage({
      type: "bgv:open-reader",
      payload: {
        id: location.origin + location.pathname,
        title: (document.querySelector("h1") || {}).textContent || document.title,
        source: location.href,
        blocks,
      },
    });
  }

  const btn = document.createElement("button");
  btn.id = "bgv-read-btn";
  btn.textContent = "🔊 Чети с гласове";
  btn.title = "Отвори четеца BG Reader Voices с текста от тази страница";
  btn.addEventListener("click", start);

  const anchor = document.getElementById("textstart") || document.querySelector(".text-content-main") || document.querySelector("#content-wrapper");
  if (anchor) {
    anchor.parentNode.insertBefore(btn, anchor);
  } else {
    btn.style.position = "fixed";
    btn.style.top = "10px";
    btn.style.right = "10px";
    btn.style.zIndex = 99999;
    document.body.appendChild(btn);
  }
})();
