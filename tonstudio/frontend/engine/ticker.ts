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
