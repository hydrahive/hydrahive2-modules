// Angaben zum ganzen Stück: Tempo, Takt, Tonart, Marken, Namen und Texte.
import type { ScoreText, SignaturePoint, TempoPoint } from "../types"
import type { MidiFile } from "./read"
import { change, omit, type ImportReport } from "./report"
import { decodeText, oneLine, shorten } from "./text"

const MAX_TEXTS = 5000
const MAX_TEXT = 1000
const MAX_COPYRIGHT = 2000
const MAX_BPM = 400
const TEXT_KINDS: Record<number, ScoreText[1]> = { 3: "name", 4: "instrument", 5: "lyric", 7: "cue", 8: "program", 9: "device" }
const MAJOR = ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"]
const MINOR = ["Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#", "G#", "D#", "A#"]

export interface TrackTexts {
  /** Spurname, sonst leer */
  name: string
  /** erster freier Text der Spur, manche Dateien nennen die Stimme nur dort */
  text: { tick: number; value: string } | null
}

export interface Meta {
  tempo: TempoPoint[]
  signature: SignaturePoint[]
  tonality: string | null
  markers: { tick: number; name: string }[]
  karaokeTitle: string
  copyright: string
  texts: ScoreText[]
  perTrack: TrackTexts[]
}

/** Kürzeste Zahl, die wieder dieselben Mikrosekunden je Viertel ergibt: 124 statt 123,9999917. */
function toBpm(us: number): number {
  for (let digits = 0; digits < 10; digits++) {
    const bpm = Number((60_000_000 / us).toFixed(digits))
    if (bpm > 0 && Math.round(60_000_000 / bpm) === us) return bpm
  }
  return 60_000_000 / us
}

/** „D minor“ aus Vorzeichen (−7 bis 7) und Tongeschlecht, sonst null. */
function tonalityOf(data: Uint8Array): string | null {
  if (data.length !== 2 || data[1] > 1) return null
  const name = (data[1] ? MINOR : MAJOR)[((data[0] << 24) >> 24) + 7]
  return name ? `${name} ${data[1] ? "minor" : "major"}` : null
}

/** Gegenstück zu `tonalityOf` für den Export, null bei frei eingetippten Tonarten. */
export function tonalityBytes(name: string): [sharps: number, minor: number] | null {
  const [, root, mode] = /^([A-G][b#]?) (major|minor)$/.exec(name) ?? []
  const index = (mode === "minor" ? MINOR : MAJOR).indexOf(root)
  return index < 0 ? null : [(index - 7) & 255, mode === "minor" ? 1 : 0]
}

/** Meta-Typ zu einer Textart */
export function textType(kind: ScoreText[1]): number {
  return Number(Object.entries(TEXT_KINDS).find(([, name]) => name === kind)?.[0] ?? 1)
}

/** Aufsteigend ohne doppelte Ticks (der letzte gewinnt), beginnt bei Tick 0. */
function toMap<T extends { tick: number }>(points: T[], first: T): T[] {
  const byTick = new Map(points.map((p) => [p.tick, p]))
  if (!byTick.has(0)) byTick.set(0, first)
  return [...byTick.values()].sort((a, b) => a.tick - b.tick)
}

/** `voiced`: Datei-Spuren mit Noten. Nur deren Namen werden Spurnamen, der Name der ersten Spur ist der Titel. */
export function collectMeta(file: MidiFile, toTick: (t: number) => number, voiced: Set<number>, report: ImportReport): Meta {
  const tempo: TempoPoint[] = []
  const signature: SignaturePoint[] = []
  const tonalities: { tick: number; name: string }[] = []
  const copyrights: string[] = []
  const texts: ScoreText[] = []
  const markers: Meta["markers"] = []
  let karaokeTitle = ""

  const perTrack = file.tracks.map((events, index) => {
    const own: TrackTexts = { name: "", text: null }
    for (const { ticks, statusByte: type, data } of events) {
      if (type >= 0x80 || type === 0x20 || type === 0x21 || type === 0x2f) continue
      const tick = toTick(ticks)
      const tonality = type === 0x59 ? tonalityOf(data) : null
      if (type === 0x51 && data.length === 3 && (data[0] || data[1] || data[2])) {
        const bpm = toBpm((data[0] << 16) | (data[1] << 8) | data[2])
        if (bpm > MAX_BPM) change(report, "tempo_limited")
        tempo.push({ tick, bpm: Math.min(bpm, MAX_BPM) })
      } else if (type === 0x58 && data.length >= 2 && data[0] >= 1 && data[0] <= 99 && data[1] <= 6) {
        signature.push({ tick, num: data[0], den: 2 ** data[1] })
      } else if (tonality) {
        tonalities.push({ tick, name: tonality })
      } else if (type >= 1 && type <= 0x0f) {
        const value = decodeText(data)
        if (!value) continue
        if (type === 2) copyrights.push(value.trim())
        else if (type === 6) markers.push({ tick, name: oneLine(value) })
        else if (type === 3 && !own.name && (voiced.has(index) || index === 0)) own.name = oneLine(value)
        else {
          texts.push([tick, TEXT_KINDS[type] ?? "text", value])
          if (type === 1 && !own.text && !/^[@\\/]/.test(value)) own.text = { tick, value: oneLine(value) }
          if (type === 1 && !karaokeTitle && value.startsWith("@T")) karaokeTitle = oneLine(value.slice(2))
        }
      } else {
        omit(report, "other")
      }
    }
    return own
  })

  tonalities.sort((a, b) => a.tick - b.tick)
  omit(report, "key_changes", tonalities.filter((t, i) => i > 0 && t.name !== tonalities[i - 1].name).length)
  texts.sort((a, b) => a[0] - b[0])
  omit(report, "texts", texts.length - MAX_TEXTS)
  return {
    tempo: toMap(tempo, { tick: 0, bpm: 120 }),
    signature: toMap(signature, { tick: 0, num: 4, den: 4 }),
    tonality: tonalities[0]?.name ?? null,
    markers: markers.sort((a, b) => a.tick - b.tick),
    karaokeTitle,
    copyright: shorten([...new Set(copyrights)].filter(Boolean).join("\n"), MAX_COPYRIGHT, report),
    texts: texts.slice(0, MAX_TEXTS).map(([tick, kind, value]) => [tick, kind, shorten(value, MAX_TEXT, report)]),
    perTrack,
  }
}
