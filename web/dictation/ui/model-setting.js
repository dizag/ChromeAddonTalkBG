// Избор на модел за реч в настройките; помни се в браузъра.
const KEY = "dictation-model";

export class ModelSetting {
  constructor(models, onChange) {
    this.models = models;
    this.select = document.createElement("select");
    for (const m of models) this.select.add(new Option(`${m.name} (${m.megabytes} MB)`, m.id));
    let saved = null;
    try { saved = localStorage.getItem(KEY); } catch {}
    if (models.some(m => m.id === saved)) this.select.value = saved;
    this.select.addEventListener("change", () => {
      try { localStorage.setItem(KEY, this.select.value); } catch {}
      onChange();
    });
    this.element = document.createElement("label");
    this.element.className = "sl";
    this.element.append("диктуване ", this.select);
  }
  get model() { return this.models.find(m => m.id === this.select.value); }
}
