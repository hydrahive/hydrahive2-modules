// Zellen der Liste als Text und zurück. Reine Funktionen, Namen kommen von außen.
import { lengthText, parseLength } from "../../core/barText"
import { isNoteEvent, readField, type EventField, type EventKind, type SongEvent } from "../../edit/eventFields"
import { rowName } from "../beat/drumNames"
import { gmLabel } from "../soundNames"
import type { BarStretch } from "../timeline/grid"

export const COLUMNS = ["tick", "kind", "number", "value", "length", "p", "r", "s"] as const
export type Column = (typeof COLUMNS)[number]
/** Die Art eines Ereignisses lässt sich nicht ändern. */
export const fieldOf = (column: Column): EventField | null => (column === "kind" ? null : column)
export const canEdit = (x: SongEvent, column: Column): boolean => column !== "kind" && readField(x, column) !== null

export interface ListLook {
  /** Takte des Songs, gezählt ab Pattern-Anfang (`Roll.bars`) */
  bars: readonly BarStretch[]
  drums: boolean
  /** Eingebaute Klangbank: Nur dort stehen die Namen der Programme fest. */
  builtin: boolean
  language: string
  controller(number: number): string
  kind(kind: EventKind): string
}

const stretchAt = (bars: readonly BarStretch[], tick: number): BarStretch => {
  let found = bars[0]
  for (const s of bars) if (s.start <= tick) found = s
  return found
}

/** Songstelle „Takt.Schlag.Tick“. Vor dem Songanfang zählen die Takte rückwärts weiter. */
export function tickText(bars: readonly BarStretch[], tick: number): string {
  const s = stretchAt(bars, tick), inside = tick - s.start, beats = Math.floor(inside / s.beat)
  return `${s.bar + Math.floor(beats / s.num)}.${(beats % s.num) + 1}.${String(inside % s.beat).padStart(3, "0")}`
}

/** „5“, „5.2“ oder „5.2.120“. `null`: Die Stelle gibt es nicht. */
export function parseTick(bars: readonly BarStretch[], text: string): number | null {
  const m = /^(-?\d{1,9})(?:[.,:\s]+(\d{1,6}))?(?:[.,:\s]+(\d{1,9}))?$/.exec(text.trim())
  if (!m) return null
  const [bar, beat, tick] = [Number(m[1]), Number(m[2] ?? 1), Number(m[3] ?? 0)]
  for (const s of bars) {
    const at = s.start + (bar - s.bar) * s.length + (beat - 1) * s.beat + tick
    if (bar >= s.bar && beat >= 1 && beat <= s.num && tick < s.beat && at < s.end) return at
  }
  return null
}

const STEPS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11, h: 11 }
/** „60“, „C4“, „F#2“, „Bb3“ oder der Name eines Schlagzeug-Klangs */
export function parsePitch(text: string, drums: boolean, language: string): number | null {
  const wanted = text.trim().toLowerCase()
  const note = /^([a-h])([#♯b♭]?)(-?\d{1,2})$/.exec(wanted)
  const pitch = /^\d{1,3}$/.test(wanted) ? Number(wanted)
    : note ? STEPS[note[1]] + (note[2] === "" ? 0 : "#♯".includes(note[2]) ? 1 : -1) + (Number(note[3]) + 1) * 12
      : drums && wanted !== "" ? Array.from({ length: 128 }, (_, i) => i).find((i) => rowName(i, true, language).toLowerCase() === wanted) ?? -1 : -1
  return pitch >= 0 && pitch <= 127 ? pitch : null
}

export function parseWhole(text: string): number | null {
  const clean = text.trim().replace("−", "-")
  return /^[+-]?\d{1,9}$/.test(clean) ? Number(clean) : null
}

const signed = (value: number, language: string) => value.toLocaleString(language, { signDisplay: "exceptZero", useGrouping: false })

/** Leer, wenn das Ereignis dieses Feld nicht hat */
export function cellText(x: SongEvent, column: Column, look: ListLook): string {
  if (column === "kind") return look.kind(isNoteEvent(x) ? "note" : x[1])
  if (column === "number" && x[1] === "cc") return `${x[2]} ${look.controller(x[2])}`
  if (column === "number" && x[1] === "program") return look.builtin && !look.drums ? gmLabel(x[2], look.language) : ""
  return canEdit(x, column) ? editText(x, column as EventField, look) : ""
}

/** Was im geöffneten Feld steht */
export function editText(x: SongEvent, field: EventField, look: ListLook): string {
  const value = readField(x, field) ?? 0
  if (field === "tick") return tickText(look.bars, value)
  if (field === "length") return lengthText(stretchAt(look.bars, x[0]), value)
  if (field === "number" && isNoteEvent(x)) return rowName(value, look.drums, look.language)
  if (field === "p") return `${(value * 100).toLocaleString(look.language, { maximumFractionDigits: 2 })} %`
  return field === "s" || x[1] === "bend" ? signed(value, look.language) : `${value}`
}

/** `null`: nicht zu verstehen. Zu große und zu kleine Werte begrenzt `writeField`. */
export function parseCell(x: SongEvent, field: EventField, text: string, look: ListLook): number | null {
  if (field === "tick") return parseTick(look.bars, text)
  // Eine Zahl allein sind Ticks: 240 Takte meint hier niemand.
  if (field === "length") return parseWhole(text) ?? parseLength(stretchAt(look.bars, x[0]), text)
  if (field === "number") return isNoteEvent(x) ? parsePitch(text, look.drums, look.language) : parseWhole(/^\s*\d+/.exec(text)?.[0] ?? "")
  if (field !== "p") return parseWhole(text)
  const share = /^\d{1,3}(?:[.,]\d+)?$/.exec(text.replace("%", "").trim())
  return share && Number(share[0].replace(",", ".")) / 100
}
