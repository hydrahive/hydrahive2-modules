// Uhr der Seite (`performance.now`, `event.timeStamp`) → Uhr des AudioContext.

type Context = Pick<AudioContext, "currentTime" | "state" | "baseLatency"> & Partial<Pick<AudioContext, "outputLatency" | "getOutputTimestamp">>

/** So weit darf das Gehörte hinter `currentTime` liegen (Bluetooth braucht einige Zehntel). Mehr ist ein veralteter Stempel. */
const MAX_LATENCY_S = 1
/** `currentTime` springt blockweise, das Gehörte kann rechnerisch kurz davor liegen. */
const AHEAD_S = 0.05

/**
 * Stelle, die **zu hören war**, als `stamp` geschah: Wer mitspielt, richtet sich nach dem Gehörten. Sie liegt um die
 * Verzögerung der Ausgabe vor `currentTime`. Zum sofortigen Erklingen taugt sie deshalb nicht, nur zum Aufnehmen.
 */
export function audioTime(ctx: Context, stamp: number, now = performance.now()): number {
  if (ctx.state !== "running") return ctx.currentTime          // die Uhr steht
  // Ohne brauchbaren Stempel gilt der Augenblick des Eintreffens.
  const ago = stamp > 0 && stamp < now ? (now - stamp) / 1000 : 0
  return Math.max(0, audibleNow(ctx, now) - ago)
}

function audibleNow(ctx: Context, now: number): number {
  const { contextTime, performanceTime } = ctx.getOutputTimestamp?.() ?? {}
  // Kurz nach dem Start stehen beide auf 0, nach einer Pause kurz auf dem alten Stand.
  if (contextTime && performanceTime) {
    const heard = contextTime + (now - performanceTime) / 1000
    if (heard > ctx.currentTime - MAX_LATENCY_S && heard < ctx.currentTime + AHEAD_S) return heard
  }
  // Ersatzweg: auf einige Millisekunden genau, weil `currentTime` blockweise springt
  return ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0)
}

const WINDOW = 33
/** So weit daneben ist es keine Schwankung mehr: Der Kontext stand, oder die Ausgabe hat gewechselt. */
const JUMP_MS = 100
const STALE_MS = 1000

/**
 * Umkehrung für den MIDI-Ausgang: Wann auf der Uhr der Seite (ms) ist zu hören, was für `time` geplant ist? Einzelne
 * Messungen schwanken um Millisekunden, das hörte man am Gerät als Wackeln. Es gilt deshalb die Mitte der letzten.
 */
export class PageClock {
  private readonly ctx: Context
  private offsets: number[] = []
  private middle = 0
  private measured = 0

  constructor(ctx: Context) {
    this.ctx = ctx
  }

  /** Misst nach. Der Ablaufplaner ruft das bei jedem Planen, rund 40-mal je Sekunde. */
  sample(now = performance.now()): void {
    if (this.ctx.state !== "running" && this.offsets.length > 0) return
    // Nach einer Pause sind beide Uhren auseinandergelaufen.
    if (now - this.measured > STALE_MS) this.offsets = []
    this.measured = now
    const offset = now - audibleNow(this.ctx, now) * 1000
    if (Math.abs(offset - this.middle) > JUMP_MS) this.offsets = []
    this.offsets.push(offset)
    if (this.offsets.length > WINDOW) this.offsets.shift()
    this.middle = [...this.offsets].sort((a, b) => a - b)[this.offsets.length >> 1]
  }

  stamp(time: number): number {
    if (this.offsets.length === 0) this.sample()
    return time * 1000 + this.middle
  }
}
