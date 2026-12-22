// Редът под полето: какво прави диктуването, докъде е свалянето, въпрос преди първото сваляне.
const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);

export class StatusLine {
  constructor() {
    this.element = el("div", { className: "dct-status", hidden: true });
    this.text = el("p");
    this.text.setAttribute("role", "status");
    this.bar = el("progress", { max: 1, hidden: true });
    this.bar.setAttribute("aria-label", "Сваляне на модела за реч");
    this.actions = el("div", { className: "dct-actions", hidden: true });
    this.element.append(this.text, this.bar, this.actions);
  }
  show(text, { progress = null, error = false } = {}) {
    this.element.hidden = !text;
    this.element.classList.toggle("dct-error", error);
    if (this.text.textContent !== text) this.text.textContent = text; // еднакъв текст не се чете пак от екранния четец
    this.bar.hidden = progress === null;
    if (progress !== null) this.bar.value = progress;
    this.actions.hidden = true;
    this.actions.replaceChildren();
  }
  ask(text, choices) {
    this.show(text);
    this.actions.append(...choices.map(({ label, act }) => {
      const b = el("button", { type: "button", textContent: label });
      b.addEventListener("click", act);
      return b;
    }));
    this.actions.hidden = false;
    this.actions.firstChild.focus({ preventScroll: true });
  }
}
