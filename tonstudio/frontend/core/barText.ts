// Songstellen und Längen als Text „Takt.Schlag.Tick“ und zurück. Reine Funktionen.
import type { SignaturePoint } from "../types"
import { barAt } from "./bars"
import { PPQ } from "./time"

export type Meter = Pick<SignaturePoint, "num" | "den">

const beatOf = ({ den }: Meter) => (PPQ * 4) / den
const join = (bar: number, beat: number, tick: number) => `${bar}.${beat}.${String(tick).padStart(3, "0")}`

/** „5“, „5.2“ oder „5.2.120“, auch mit Komma, Doppelpunkt oder Leerzeichen getrennt */
function numbers(text: string): (number | undefined)[] | null {
  const m = /^(\d{1,9})(?:[.,:\s]+(\d{1,6}))?(?:[.,:\s]+(\d{1,9}))?$/.exec(text.trim())
  return m && m.slice(1).map((x) => (x === undefined ? undefined : Number(x)))
}

/** Songstelle, Takt und Schlag zählen ab 1 */
export function placeText(map: readonly SignaturePoint[], tick: number): string {
  const at = barAt(map, tick)
  return join(at.bar, at.beat, at.tick)
}

/** Umkehrung von `placeText`. `null`: keine Songstelle, oder den Schlag gibt es in diesem Takt nicht. */
export function parsePlace(map: readonly SignaturePoint[], text: string): number | null {
  const parts = numbers(text)
  if (!parts) return null
  const [bar = 0, beat = 1, tick = 0] = parts
  if (bar < 1 || beat < 1) return null
  let first = 1
  for (let i = 0; ; i++) {
    const meter = map[i] ?? { num: 4, den: 4 }
    const from = i === 0 ? 0 : map[i].tick
    const to = map[i + 1]?.tick ?? Infinity
    const length = meter.num * beatOf(meter)
    const bars = Math.ceil((to - from) / length)
    if (bar >= first + bars) {
      first += bars
      continue
    }
    const at = from + (bar - first) * length + (beat - 1) * beatOf(meter) + tick
    return beat <= meter.num && tick < beatOf(meter) && at < to ? at : null
  }
}

/** Länge in Takten, Schlägen und Ticks, alle ab 0. Es gilt die Taktart `meter`, auch über einen Taktwechsel hinweg. */
export function lengthText(meter: Meter, ticks: number): string {
  const beat = beatOf(meter)
  const bar = beat * meter.num
  return join(Math.floor(ticks / bar), Math.floor((ticks % bar) / beat), ticks % beat)
}

export function parseLength(meter: Meter, text: string): number | null {
  const parts = numbers(text)
  if (!parts) return null
  const [bars = 0, beats = 0, ticks = 0] = parts
  return (bars * meter.num + beats) * beatOf(meter) + ticks
}
