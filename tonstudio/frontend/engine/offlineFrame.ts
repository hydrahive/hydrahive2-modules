// Eigenes, unsichtbares Fenster für einen Offline-Render. Chromium gibt einen OfflineAudioContext, der mit einem
// Worklet-Modul gerechnet hat, erst mit seinem Fenster wieder frei: Im Hauptfenster blieb je Render der ganze Klang
// liegen (gemessen 120 MB bei 4,5 Minuten), auch bei geschlossenem Port und verworfenem Ergebnis.

type Realm = Window & typeof globalThis

/** Ruft `work` mit einem frischen leeren Fenster auf und entfernt es danach samt allem, was darin entstand. */
export async function inOwnFrame<T>(work: (realm: Realm) => Promise<T>): Promise<T> {
  const frame = document.createElement("iframe")
  frame.hidden = true
  frame.setAttribute("aria-hidden", "true")
  try {
    // Firefox tauscht das erste leere Dokument noch aus, erst nach `load` steht das endgültige.
    await new Promise<void>((resolve) => {
      frame.onload = () => resolve()
      document.body.append(frame)
    })
    return await work(frame.contentWindow as Realm)
  } finally {
    frame.remove()
  }
}

/** Kopie, die zum Hauptfenster gehört: Das Original hielte das entfernte Fenster fest. */
export function ownCopy(sound: AudioBuffer): AudioBuffer {
  const { length, numberOfChannels, sampleRate } = sound
  const copy = new AudioBuffer({ length, numberOfChannels, sampleRate })
  for (let side = 0; side < numberOfChannels; side++) copy.copyToChannel(sound.getChannelData(side), side)
  return copy
}

/** Scheitert sofort, wenn `signal` abbricht. Anhalten lässt sich ein laufender Render nicht, er endet mit seinem Fenster. */
export function unlessAborted<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise<T>((done, fail) => {
    const stop = () => fail(signal.reason)
    if (signal.aborted) stop()
    signal.addEventListener("abort", stop, { once: true })
    work.then(done, fail).finally(() => signal.removeEventListener("abort", stop))
  })
}
