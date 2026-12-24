// Fertigen Klang messen und auf eine Ziel-Lautheit bringen: nur lauter oder leiser, wo der Platz reicht, sonst über den
// Limiter der Summe in einem zweiten Durchgang. Keine Spitze liegt danach über der Grenze, auch nicht zwischen den Werten.
import { addWorklet } from "./library"
import { LoudnessScan } from "./loudness"
import { inOwnFrame, unlessAborted } from "./offlineFrame"
import { samplePeak, truePeak } from "./truePeak"

/** Obergrenze der Spitzen in dB. Der Abstand zu 0 fängt auf, was MP3 beim Umrechnen dazugibt. */
export const PEAK_DB = -1
/** So weit drückt der Limiter die lauteste Stelle höchstens zusammen. Mehr klänge gequetscht, dann lieber leiser als gewünscht. */
export const MAX_DRIVE_DB = 12
/** Zwischen den Werten steigt es meist um so viel höher, darum hält der Limiter gleich etwas mehr Abstand. */
const SPARE_DB = 0.3
/** So nah am Ziel ist es gut */
const NEAR_LU = 0.1
const MAX_PASSES = 4
/** Der Limiter schluckt einen Teil der Verstärkung, deshalb etwas mehr nachlegen, als fehlt. */
const STEP = 1.3
/** Vorausblick des Limiters, siehe dynamics.worklet.js */
const LOOK_S = 0.005
/** Um so viele Werte kommt der Klang aus dem Limiter später heraus */
export const limiterDelay = (sampleRate: number): number => Math.max(2, Math.round(LOOK_S * sampleRate)) - 1

const db = (v: number): number => 20 * Math.log10(v)
const factorOf = (gainDb: number): number => 10 ** (gainDb / 20)

export interface Levels {
  /** Gesamt in LUFS, −∞ bei Stille oder unter 0,4 s */
  loudness: number
  /** Höchster Abtastwert und höchste Spitze samt Zwischenwerten, in dB */
  peakDb: number
  truePeakDb: number
}

export interface Mastered {
  sides: Float32Array[]
  /** Damit wird jeder Wert beim Schreiben noch malgenommen: Eine zweite Fassung im Speicher ist nicht nötig. */
  factor: number
  /** So, wie es in der Datei steht, also mit `factor` */
  levels: Levels
  /** So viel lauter ging es hinein, vor dem Limiter */
  gainDb: number
  limited: boolean
}

/** Lässt Klicks und Bilder dazwischen. `setTimeout` liefe in einem Reiter im Hintergrund nur einmal je Sekunde. */
const breathe = () => new Promise<void>((go) => {
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = () => { port1.close(); go() }
  port2.postMessage(0)
})

/** Misst in Stücken von einer Sekunde, dazwischen bleibt die Seite bedienbar. */
export async function measure(sides: readonly Float32Array[], sampleRate: number, signal?: AbortSignal): Promise<Levels> {
  const length = sides[0].length
  const scan = new LoudnessScan(sides.length, sampleRate)
  let peak = 0, between = 0
  for (let from = 0; from < length; from += sampleRate) {
    const to = Math.min(length, from + sampleRate)
    scan.push(sides, from, to)
    for (const side of sides) {
      peak = Math.max(peak, samplePeak(side, from, to))
      between = truePeak(side, from, to, between)
    }
    await breathe()
    signal?.throwIfAborted()
  }
  return { loudness: scan.meter.values.integrated, peakDb: db(peak), truePeakDb: db(between) }
}

const louder = ({ loudness, peakDb, truePeakDb }: Levels, by: number): Levels => ({ loudness: loudness + by, peakDb: peakDb + by, truePeakDb: truePeakDb + by })

/** Unverändert, nur gemessen */
export async function asMixed(sides: Float32Array[], sampleRate: number, signal?: AbortSignal): Promise<Mastered> {
  return { sides, factor: 1, levels: await measure(sides, sampleRate, signal), gainDb: 0, limited: false }
}

/** Bringt den Klang auf `target` LUFS. Wie nah es gelang, steht in `levels`. `pass` zählt die Durchgänge des Limiters ab 1. */
export async function toTarget(
  sides: Float32Array[], sampleRate: number, target: number, releaseMs: number, signal?: AbortSignal, pass?: (n: number) => void,
): Promise<Mastered> {
  const raw = await measure(sides, sampleRate, signal)
  const room = PEAK_DB - raw.truePeakDb
  // Nichts Messbares: Es gibt kein Ziel, nur die Grenze für Spitzen gilt weiter.
  const wanted = Number.isFinite(raw.loudness) ? target - raw.loudness : Math.min(0, room)
  if (wanted <= room) return { sides, factor: factorOf(wanted), levels: louder(raw, wanted), gainDb: wanted, limited: false }

  const most = room + MAX_DRIVE_DB
  let gainDb = Math.min(wanted, most), ceiling = PEAK_DB - SPARE_DB
  for (let n = 1; ; n++) {
    pass?.(n)
    const out = await limit(sides, sampleRate, gainDb, ceiling, releaseMs, signal)
    const levels = await measure(out, sampleRate, signal)
    const over = Math.max(0, levels.truePeakDb - PEAK_DB)
    const missing = target - (levels.loudness - over)
    const next = Math.min(most, gainDb + missing * STEP)
    const settled = over === 0 && next === gainDb
    // Was am Ende noch über der Grenze liegt, wird im Ganzen leiser: Die Grenze gilt immer, das Ziel nur, wenn es geht.
    if (Math.abs(missing) <= NEAR_LU || settled || n === MAX_PASSES) return { sides: out, factor: factorOf(-over), levels: louder(levels, -over), gainDb, limited: true }
    ceiling -= over
    gainDb = next
  }
}

/** Ein Durchgang: Verstärkung, dann der Limiter der Summe. Seine Verzögerung ist herausgerechnet. */
function limit(sides: readonly Float32Array[], sampleRate: number, gainDb: number, ceiling: number, release: number, signal?: AbortSignal): Promise<Float32Array[]> {
  return inOwnFrame(async (realm) => {
    const frames = sides[0].length
    const late = limiterDelay(sampleRate)
    const ctx = new realm.OfflineAudioContext({ numberOfChannels: 2, sampleRate, length: frames + late })
    await addWorklet(ctx)
    const buffer = new realm.AudioBuffer({ numberOfChannels: 2, sampleRate, length: frames })
    sides.forEach((side, i) => buffer.copyToChannel(side as Float32Array<ArrayBuffer>, i))
    const source = new realm.AudioBufferSourceNode(ctx, { buffer })
    const limiter = new realm.AudioWorkletNode(ctx, "hh-limiter", {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit", parameterData: { ceiling, release },
    })
    source.connect(new realm.GainNode(ctx, { gain: factorOf(gainDb) })).connect(limiter).connect(ctx.destination)
    source.start()
    const sound = await unlessAborted(ctx.startRendering(), signal)
    return [0, 1].map((side) => {
      const out = new Float32Array(frames)
      sound.copyFromChannel(out, side, late)
      return out
    })
  })
}
