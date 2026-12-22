// Бутонът с микрофона. state: idle | busy | listening | speaking
const NS = "http://www.w3.org/2000/svg";
const ICON = "M12 4a2.8 2.8 0 0 0-2.8 2.8v4.4a2.8 2.8 0 0 0 5.6 0V6.8A2.8 2.8 0 0 0 12 4zM6.2 11.2a5.8 5.8 0 0 0 11.6 0M12 17v3M9 20h6";

export class MicButton {
  constructor(onPress) {
    const svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true");
    for (const [k, v] of Object.entries({ d: ICON, fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(k, v);
    svg.append(path);
    this.element = Object.assign(document.createElement("button"), { type: "button", className: "ib dct-mic", title: "Диктувай автор или заглавие" });
    this.element.setAttribute("aria-label", "Диктувай автор или заглавие");
    this.element.append(svg);
    this.element.addEventListener("click", onPress);
    this.show("idle");
  }
  show(state) {
    this.element.dataset.state = state;
    this.element.setAttribute("aria-pressed", String(state !== "idle"));
  }
}
