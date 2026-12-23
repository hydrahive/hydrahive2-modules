// Takt für den Ablaufplaner.
export const INTERVAL_MS = 25

export interface Ticker {
  start(tick: () => void): void
  stop(): void
  dispose(): void
}

/** Zeitgeber der Seite. In einem Hintergrund-Reiter bremst der Browser ihn auf einen Takt je Sekunde oder weniger. */
export function intervalTicker(): Ticker {
  let timer: ReturnType<typeof setInterval> | undefined
  const stop = () => clearInterval(timer)
  return {
    start(tick) {
      stop()
      timer = setInterval(tick, INTERVAL_MS)
    },
    stop,
    dispose: stop,
  }
}

/** Eigene Datei statt `blob:`, das die CSP des Servers sperrt. In dieser Schreibweise baut Vite sie mit. */
const openWorker = () => new Worker(new URL("./tickWorker.ts", import.meta.url), { type: "module" })

/**
 * Zeitgeber aus einem Worker, den der Browser im Hintergrund nicht bremst. Bis der Worker sich zum ersten Mal meldet,
 * taktet die Seite. Startet er nie, bleibt es dabei.
 */
export function workerTicker(open: () => Worker = openWorker): Ticker {
  const page = intervalTicker()
  let running: (() => void) | null = null
  let worker: Worker | null = null

  const drop = () => {
    worker?.terminate()
    worker = null
  }
  try {
    worker = open()
    worker.onmessage = () => {
      page.stop()
      // Nach dem Anhalten kann noch ein Takt unterwegs sein
      running?.()
    }
    worker.onerror = (e) => {
      e.preventDefault()
      drop()
      if (running) page.start(running)
    }
  } catch {
    // Kein Worker möglich: die Seite taktet
  }

  const stop = () => {
    running = null
    page.stop()
    worker?.postMessage(0)
  }
  return {
    start(tick) {
      running = tick
      page.start(tick)
      worker?.postMessage(INTERVAL_MS)
    },
    stop,
    dispose() {
      stop()
      drop()
    },
  }
}
