// Aufträge zum Nachbearbeiten einer instrumentalen Fassung, je Anfrage genau eine Änderung. Englisch wie in prompt.ts. Reine Funktionen.
import { tempoClock } from "../../core/time"
import type { EditKind, ProduceJob, Section, Song } from "../../types"
import { NO_VOCALS } from "./prompt"
import { MAX_S } from "./range"

export const EDIT_KINDS = ["remove", "add", "swap", "isolate", "section", "extend"] as const satisfies readonly EditKind[]
export const INSTRUMENTS = {
  drums: "drums and percussion", bass: "bass", guitar: "guitars", piano: "piano", strings: "strings", brass: "brass", woodwinds: "woodwinds", synth: "synthesizers", lead: "lead melody instrument",
} as const
export type InstrumentId = keyof typeof INSTRUMENTS
export const INSTRUMENT_IDS = Object.keys(INSTRUMENTS) as InstrumentId[]
export const MAX_INSTRUMENT = 80
/** So viele Sekunden kann eine Fassung länger werden. */
export const LONGER = [10, 20, 30, 60] as const

/** `own`: selbst eingetippt */
export interface Instrument {
  id: InstrumentId | "own"
  text: string
}
export interface EditWish {
  kind: EditKind
  instrument: Instrument
  /** Beim Tauschen: was stattdessen spielt */
  other: Instrument
  sectionId: string | null
  seconds: number
}

const english = ({ id, text }: Instrument): string => (id === "own" ? text.trim().replace(/\s+/g, " ") : INSTRUMENTS[id])

export interface EditSpan {
  section: Section
  /** Sekunden in der Datei der Fassung */
  from: number
  to: number
}
/** Kürzer lohnt kein eigener Auftrag. */
const MIN_SPAN_S = 1
const tenth = (s: number) => Math.round(s * 10) / 10
/** Abschnitte des Songs, die in der Fassung vorkommen, auf ihre Länge beschnitten. `late`: gemessener Versatz */
export function editSpans(song: Song, { from_s, result }: Pick<ProduceJob, "from_s" | "result">, late = 0): EditSpan[] {
  const clock = tempoClock(song.tempo_map), length = result?.duration ?? 0
  const inside = (tick: number) => tenth(Math.min(length, Math.max(0, clock.toSeconds(tick) - from_s + late)))
  return [...song.sections].sort((a, b) => a.tick_start - b.tick_start).map((section) => ({ section, from: inside(section.tick_start), to: inside(section.tick_end) })).filter((x) => x.to - x.from >= MIN_SPAN_S)
}

export const fitsLonger = (duration: number, seconds: number): boolean => duration + seconds <= MAX_S

export const EDIT_PROBLEMS = ["instrument", "same", "section", "long"] as const
/** Was vor dem Bestellen noch fehlt oder nicht geht */
export function editProblem({ kind, instrument, other, seconds }: EditWish, span: EditSpan | undefined, duration: number): (typeof EDIT_PROBLEMS)[number] | null {
  if (kind === "section") return span ? null : "section"
  if (kind === "extend") return fitsLonger(duration, seconds) ? null : "long"
  if (!english(instrument) || (kind === "swap" && !english(other))) return "instrument"
  return kind === "swap" && english(instrument).toLowerCase() === english(other).toLowerCase() ? "same" : null
}

/** 83.5 → „1:23.5“ */
function clockText(seconds: number): string {
  const tenths = Math.round(seconds * 10), rest = tenths % 600
  return `${Math.floor(tenths / 600)}:${String(Math.floor(rest / 10)).padStart(2, "0")}.${rest % 10}`
}
const KINDS: Record<Section["kind"], string> = { intro: "the intro", verse: "a verse", prechorus: "a pre-chorus", chorus: "a chorus", bridge: "the bridge", solo: "a solo", outro: "the outro", other: "" }

export function editPrompt({ kind, instrument, other, seconds }: EditWish, span: EditSpan | undefined, duration: number): string {
  const one = english(instrument), two = english(other)
  const same = "Keep everything else exactly as it is: the same melody, chords, rhythm, tempo, timing, sound, mix and total length."
  const text = (() => {
    switch (kind) {
      case "remove": return `Remove the ${one} from this recording completely. Do not add anything in its place. ${same}`
      case "add": return `Add ${one} to this recording, following its existing chords and groove. ${same}`
      case "swap": return `Replace the ${one} in this recording with ${two}, playing exactly the same notes and rhythm. ${same}`
      case "isolate": return `Isolate the ${one} in this recording: remove every other instrument and leave only the ${one}. Keep its notes, rhythm, tempo, timing, sound and the total length exactly as they are, with silence wherever it does not play.`
      case "extend": return `Extend this recording by ${seconds} seconds at the end, to a total length of ${clockText(duration + seconds)}. Continue it naturally with the same instruments, key, tempo and style, and give it a proper ending. Keep the existing part exactly as it is.`
      case "section": {
        if (!span) return ""
        const what = KINDS[span.section.kind], start = clockText(span.from), end = clockText(span.to)
        const before = span.from > 0 && `before ${start}`, after = span.to < tenth(duration) && `after ${end}`
        const rest = [before, after].filter(Boolean).join(" and ")
        return `Recreate only the part from ${start} to ${end} of this recording${what && ` (${what})`} with a new arrangement in the same key, tempo, style and chord progression. ${rest && `Keep everything ${rest} exactly as it is, with seamless transitions. `}Keep the total length.`
      }
    }
  })()
  return `${text} ${NO_VOCALS}`
}
