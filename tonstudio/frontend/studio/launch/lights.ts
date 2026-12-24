// Lichteffekte auf den Pads: Ein Anschlag schickt Licht über das Feld. Reine Rechnung, Zeiten in Millisekunden. Gezeichnet
// wird in lightShow.ts.
//
// Gegen gefährliches Blitzen: Jedes Pad wird höchstens alle `GAP` einmal hell und wieder dunkel. In keiner Sekunde beginnen
// dort mehr als drei Wechsel zwischen heller und dunkler, egal wie schnell jemand spielt. Träfe weiteres Licht zugleich ein,
// mischt sich nur die Farbe. Liegt es zu dicht an anderem, gilt an diesem Pad das frühere.
import { seededRandom } from "../../core/random"
import { columnOf, PADS, rowOf } from "./deviceModel"

export const EFFECTS = ["wave", "cross", "rain", "sparks"] as const
export type Effect = (typeof EFFECTS)[number]
export type Rgb = readonly [red: number, green: number, blue: number]

export interface Hit {
  /** `pulse`: Das ganze Feld leuchtet einmal auf, `pad` zählt dann nicht. */
  effect: Effect | "pulse"
  pad: number
  color: Rgb
  time: number
  /** Startwert der Funken: Derselbe ergibt dieselben Funken. */
  seed: number
}

/** Licht auf einem Pad */
interface Flash {
  start: number
  /** Größte Helligkeit, 0 bis 1 */
  peak: number
  color: Rgb
}
/** Je Pad, was dort leuchtet und leuchten wird */
export type Field = readonly (readonly Flash[])[]
export const DARKNESS: Field = PADS.map(() => [])

/** Heller werden, hell bleiben, dunkler werden */
const [RISE, HOLD, FALL] = [60, 40, 180]
/** So lange braucht das Licht von einem Pad zum nächsten. Kürzer, und die Welle wäre ein Fleck statt eines Rings. */
const STEP = 70
export const FLASH_MS = RISE + HOLD + FALL
/** Länger dauert kein Anschlag. */
export const EFFECT_MS = 1000
/** Vier Wechsel hintereinander (hell, dunkel, hell, dunkel) dauern damit über eine Sekunde, auch wenn Licht vorzeitig ausgeht. */
export const GAP = 1000
/** So dicht beieinander gilt Licht als gleichzeitig */
const TOGETHER = RISE

const SPARKS = 14
const PULSE_PEAK = 0.6
const fading = (steps: number) => 1 - steps * 0.07

/** Wann und wie hell ein Anschlag ein Pad trifft, `null`: gar nicht */
function reach({ effect, pad, seed }: Hit): (target: number) => { delay: number; peak: number } | null {
  const [row, column] = [rowOf(pad), columnOf(pad)]
  if (effect === "pulse") return () => ({ delay: 0, peak: PULSE_PEAK })
  if (effect === "sparks") {
    const random = seededRandom(seed)
    const order = PADS.map((target) => ({ target, rank: target === pad ? -1 : random() })).sort((a, b) => a.rank - b.rank)
    const sparks = new Map(order.slice(0, SPARKS + 1).map(({ target }, i) => [target, i === 0 ? { delay: 0, peak: 1 } : { delay: random() * 500, peak: 0.6 + random() * 0.4 }]))
    return (target) => sparks.get(target) ?? null
  }
  return (target) => {
    const [down, across] = [rowOf(target) - row, Math.abs(columnOf(target) - column)]
    if (effect === "wave") {
      const far = Math.hypot(down, across)
      return { delay: far * STEP, peak: fading(far) }
    }
    if (effect === "cross") return down === 0 || across === 0 ? { delay: (Math.abs(down) + across) * STEP, peak: fading(Math.abs(down) + across) } : null
    // Unter dem Pad fällt der Tropfen weiter, daneben fallen schwächere von ganz oben: Auch unten gespielt sieht man Regen.
    if (across === 0) return down < 0 ? null : { delay: down * STEP, peak: fading(down) }
    return across > 2 ? null : { delay: across * 90 + rowOf(target) * STEP, peak: 0.85 - across * 0.15 }
  }
}

const mixed = (a: Rgb, b: Rgb): Rgb => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]

/** Das Feld samt einem neuen Anschlag. Was für die Pausen nicht mehr zählt, fällt weg. */
export function addHit(field: Field, hit: Hit): Field {
  const at = reach(hit)
  return field.map((old, pad) => {
    const flashes = old.filter((f) => f.start > hit.time - GAP)
    const light = at(pad)
    if (!light) return flashes
    const start = hit.time + light.delay
    const near = flashes.filter((f) => Math.abs(f.start - start) < GAP)
    // Was schon leuchtet, ändert sich nicht mehr. Was erst unterwegs ist, weicht früherem Licht.
    const free = near.every((f) => f.start >= hit.time)
    const same = near.find((f) => Math.abs(f.start - start) <= TOGETHER)
    if (free && same) return flashes.map((f) => (f === same ? { ...f, color: mixed(f.color, hit.color) } : f))
    if (!free || near.some((f) => f.start < start)) return flashes
    return [...flashes.filter((f) => !near.includes(f)), { start, peak: light.peak, color: hit.color }]
  })
}

/** Helligkeit 0 bis 1 und Farbe eines Pads, `null`: dunkel */
export function lightAt(flashes: readonly Flash[], time: number): { level: number; color: Rgb; start: number } | null {
  const flash = flashes.find((f) => f.peak > 0 && time > f.start && time < f.start + FLASH_MS)
  if (!flash) return null
  const age = time - flash.start
  const share = age < RISE ? age / RISE : age < RISE + HOLD ? 1 : (FLASH_MS - age) / FALL
  return { level: share * flash.peak, color: flash.color, start: flash.start }
}

export const isOver = (field: Field, time: number): boolean => field.every((flashes) => flashes.every((f) => f.peak === 0 || time >= f.start + FLASH_MS))

/** Alles dunkel. Was schon geleuchtet hat, zählt weiter für die Pausen: Aus- und Einschalten darf sie nicht verkürzen. */
export const darkened = (field: Field, time: number): Field =>
  field.map((flashes) => flashes.filter((f) => f.start <= time && f.start > time - GAP).map((f) => ({ ...f, peak: 0 })))

const WHITE: Rgb = [255, 255, 255]
/** Helligkeit einer Farbe für das Auge, 0 bis 1 (WCAG) */
export function luminance(color: Rgb): number {
  const [r, g, b] = color.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** Heller darf Licht hinter heller Schrift nicht sein, sonst fiele ihr Kontrast unter 4,5. */
const BEHIND_TEXT = 0.13

/** `full`: helles Pad mit dunkler Schrift. `weak`: dunkles mit heller. `none`: blinkt oder pulsiert schon selbst. */
export type Base = "full" | "weak" | "none"
/** Größte Deckkraft des Lichts */
export const STRENGTH: Record<Base, number> = { full: 0.95, weak: 0.85, none: 0 }

/** Lichtfarbe auf einem Pad. Helle leuchten fast weiß auf, sonst sähe man gelbes Licht auf Gelb nicht, auf dunklen ist es gedämpft. */
export function lightOn(base: Base, color: Rgb): Rgb {
  if (base !== "weak") return mixed(mixed(mixed(color, WHITE), WHITE), WHITE)
  const share = Math.min(1, (BEHIND_TEXT / luminance(color)) ** (1 / 2.4))
  return [color[0] * share, color[1] * share, color[2] * share]
}

/** Farbe des Lichtrands. Er liegt neben der Schrift und darf darum auch auf dunklen Pads hell sein. */
export const rimOn = (color: Rgb): Rgb => mixed(color, WHITE)

/** Farbe eines Pads („#rrggbb“) als Licht, `null` (unbeleuchtet): weiß */
export function rgbOf(hex: string | null): Rgb {
  const found = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? "")
  return found ? [parseInt(found[1], 16), parseInt(found[2], 16), parseInt(found[3], 16)] : WHITE
}
