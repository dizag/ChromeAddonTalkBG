// Кога може да се сваля тихо: има кой да пази файловете (service worker), човекът не пести данни
// и гласът за четене вече е зареден — той е по-важен и не бива да чака заради микрофона.
const LONGEST_WAIT_MS = 20000;

const readerReady = new Promise(resolve => {
  document.addEventListener("tralala:ready", resolve, { once: true });
  setTimeout(resolve, LONGEST_WAIT_MS); // четецът може да е бил готов преди нас или да не успее
});

const storageReady = new Promise(resolve => {
  const worker = navigator.serviceWorker;
  if (!worker) return;
  if (worker.controller) resolve();
  else worker.addEventListener("controllerchange", resolve, { once: true });
});

/** Може ли изобщо да се сваля без въпрос на това устройство. */
export const quietAllowed = "serviceWorker" in navigator && !navigator.connection?.saveData;

/** Изпълнява се, когато моментът дойде. */
export const rightMoment = Promise.all([readerReady, storageReady]);
