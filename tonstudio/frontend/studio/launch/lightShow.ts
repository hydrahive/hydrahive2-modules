// Zeichnet die Lichteffekte (lights.ts) direkt auf die Pads, Bild für Bild und ohne React. Läuft nur, solange etwas leuchtet.
// Jedes Pad hat dafür unter seiner Beschriftung eine eigene Fläche (`data-light`), die keine Klicks annimmt.
import { create } from "zustand"
import type { SlotName } from "../../types"
import { useLive } from "../live"
import { recall, remember } from "../memory"
import { usePlayer } from "../player"
import { GREEN } from "./deviceModel"
import { addHit, darkened, DARKNESS, EFFECTS, isOver, lightAt, lightOn, rgbOf, rimOn, STRENGTH, type Base, type Effect, type Field, type Hit, type Rgb } from "./lights"

export type LightChoice = Effect | "off"
export const LIGHT_CHOICES: readonly LightChoice[] = ["off", ...EFFECTS]
const saved = recall("launch-light")
export const useLights = create<{ effect: LightChoice }>()(() => ({ effect: LIGHT_CHOICES.find((x) => x === saved) ?? "wave" }))

const motion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null
/** Wer im System Bewegung reduziert hat, bekommt keine Effekte. */
export const isCalm = (): boolean => motion?.matches ?? false
export function watchCalm(changed: () => void): () => void {
  motion?.addEventListener("change", changed)
  return () => motion?.removeEventListener("change", changed)
}

/** Breite des Lichtrands: der Abstand der Schrift vom Rand des Pads (`p-[6%]` in PadGrid.tsx), am Gerät gemessen */
const RIM = "0.6cqmin"
const css = (color: Rgb): string => `rgb(${color.map(Math.round).join(" ")})`

let field: Field = DARKNESS
let spots: readonly HTMLElement[] = []
/**
 * Pads, die gerade Licht bekommen, und wie sie bei dessen Beginn aussahen. Ändert sich ein Pad mittendrin (es blinkt, spielt oder
 * hört auf), geht dieses Licht aus und kommt nicht wieder: Sonst spränge die Helligkeit zu oft.
 */
const lit = new Map<number, { start: number; base: Base }>()
let frame = 0
let count = 0

/** Die Flächen der 64 Pads, die gerade zu sehen sind. Liefert die Abmeldung. */
export function lightUp(next: readonly HTMLElement[]): () => void {
  spots = next
  lit.clear()
  return () => { if (spots === next) { spots = []; lit.clear() } }
}

function draw(): void {
  const now = performance.now()
  if (isCalm()) field = darkened(field, now)
  spots.forEach((spot, pad) => {
    const light = field[pad].length > 0 ? lightAt(field[pad], now) : null
    if (!light) {
      if (lit.delete(pad)) spot.style.opacity = "0"
      return
    }
    let held = lit.get(pad)
    if (held?.start !== light.start) lit.set(pad, held = { start: light.start, base: spot.dataset.light as Base })
    if (held.base !== spot.dataset.light) held.base = "none"
    const { base } = held
    spot.style.backgroundColor = css(lightOn(base, light.color))
    spot.style.boxShadow = `inset 0 0 0 ${RIM} ${css(rimOn(light.color))}`
    spot.style.opacity = (light.level * STRENGTH[base]).toFixed(3)
  })
  frame = spots.length > 0 && !isOver(field, now) ? requestAnimationFrame(draw) : 0
}

function add(effect: Hit["effect"], pad: number, color: string | null): void {
  if (spots.length === 0 || isCalm()) return
  field = addHit(field, { effect, pad, color: rgbOf(color), time: performance.now(), seed: ++count })
  if (frame === 0) frame = requestAnimationFrame(draw)
}

/** Ein Pad wurde angeschlagen. `color`: seine Farbe, `null`: unbeleuchtet */
export function strike(pad: number, color: string | null): void {
  const { effect } = useLights.getState()
  if (effect !== "off") add(effect, pad, color)
}

/** Gilt ab dem nächsten Anschlag. „Aus“ löscht auch, was noch leuchtet. */
export function chooseEffect(effect: LightChoice): void {
  useLights.setState({ effect })
  remember("launch-light", effect)
  if (effect === "off") field = darkened(field, performance.now())
}

/** Zeile, die am Taktende beginnt */
let coming: SlotName | null = null
/** Das Feld leuchtet einmal auf, wenn die gerade gestartete Zeile wirklich beginnt. */
export function pulseWith(slot: SlotName): void {
  coming = slot
  check()
}
function check(): void {
  if (coming === null) return
  const tracks = Object.values(useLive.getState().tracks)
  const { state, loading } = usePlayer.getState()
  if (state === "stopped" && !loading) { coming = null; return }
  if (state !== "playing" || tracks.some((x) => x.next === coming)) return
  const begun = tracks.some((x) => x.now === coming)
  coming = null
  if (begun && useLights.getState().effect !== "off") add("pulse", 0, GREEN)
}
useLive.subscribe(check)
usePlayer.subscribe(check)
