// Eine Stimme aus MusicXML, Takt für Takt, noch so, wie sie geschrieben steht. Reine Funktionen bis auf den Bericht.
import { MusicXmlError } from "./errors"
import { applyLoudness, loudMarks, type LoudMark } from "./loudness"
import { countExtras, readNote, staffOf, type ReadNote } from "./noteRead"
import type { RepeatMarks } from "./repeats"
import { change, omit, type MusicXmlReport } from "./report"
import type { PartInfo } from "./sounds"
import { chordName, metronomeBpm, numberOf, percentVelocity, tonalityName, wholeOf } from "./values"
import { child, childrenOf, textIn, type XmlNode } from "./xmlRead"

const PPQ = 480
/** Etwas unter MAX_TICK aus backend/song_model_midi.py */
export const LAST_TICK = 999_000_000
const MAX_BPM = 400

export interface At<T> {
  at: number
  value: T
}
export interface ReadBar {
  notes: ReadNote[]
  tempos: At<number>[]
  chords: At<string>[]
  sections: At<string>[]
  time: { num: number; den: number } | null
  tonality: string | null
  repeat: RepeatMarks
  /** Ticks bis zur letzten Note oder Pause, 0: leer */
  length: number
  /** Auftakt oder anderer Takt, der nicht mitzählt */
  implicit: boolean
}

/** Taktart, auch zusammengesetzt wie 3+2. `null`: keine, die ein Song kennt */
function timeOf(node: XmlNode): ReadBar["time"] {
  const beats = childrenOf(node, "beats"), types = childrenOf(node, "beat-type").slice(0, 9).map((t) => wholeOf(t.text, 1, 64)), den = Math.max(...types.map((t) => t ?? 0))
  if (beats.length === 0 || beats.length > 8 || beats.length !== types.length || !types.every((t) => t !== null && (t & (t - 1)) === 0)) return null
  const num = beats.reduce((sum, { text }, i) => sum + text.split("+").reduce((n, x) => n + (wholeOf(x, 1, 99) ?? NaN), 0) * (den / types[i]!), 0)
  return num >= 1 && num <= 99 ? { num, den } : null
}

/** Zeichen, die schon in Tonhöhe, Tempo oder Lautstärke stecken. Bei `octave-shift` steht die Note so da, wie sie klingt. */
const COVERED = new Set(["metronome", "octave-shift"])
const JUMPS = ["dacapo", "dalsegno", "tocoda", "fine", "segno", "coda"]

/** Liest alle Takte einer Stimme. Notenwerte, Transponieren und Lautstärke gelten über Taktstriche hinweg, bis etwas anderes dasteht. */
export function readPart(part: XmlNode, info: PartInfo, report: MusicXmlReport): ReadBar[] {
  let divisions = 0, nominal = 4 * PPQ, held: LoudMark[] = []
  /** Halbtöne vom Geschriebenen zum Klang, je System. Unter `""` steht, was für alle gilt. */
  const shifts = new Map<string, number>(), shiftOf = (staff: string) => shifts.get(staff) ?? shifts.get("") ?? 0
  const ticks = (text: string): number => {
    const value = numberOf(text, 0, 1e9)
    if (value === null) throw new MusicXmlError("damaged")
    if (divisions === 0) {
      divisions = 1
      change(report, "no_divisions")
    }
    return (value * PPQ) / divisions
  }
  const offsetOf = (node: XmlNode): number => {
    const value = numberOf(textIn(node, "offset"), -1e6, 1e6)
    return value === null || divisions === 0 ? 0 : (value * PPQ) / divisions
  }

  return childrenOf(part, "measure").map((measure): ReadBar => {
    const bar: ReadBar = {
      notes: [], tempos: [], chords: [], sections: [], time: null, tonality: null, repeat: { forward: false, times: 0, ending: null, endingStop: false }, length: 0, implicit: measure.attributes.get("implicit") === "yes",
    }
    let pos = 0, last = 0
    const loud: LoudMark[] = []
    const reach = (to: number) => {
      if (to > LAST_TICK) throw new MusicXmlError("too_long")
      bar.length = Math.max(bar.length, to)
    }
    const tempo = (at: number, bpm: number) => {
      if (bpm > MAX_BPM) change(report, "tempo_limited")
      bar.tempos.push({ at, value: Math.min(MAX_BPM, bpm) })
    }
    /** `true`: Hier stand ein Tempo. */
    const readSound = (node: XmlNode, at: number): boolean => {
      if (JUMPS.some((j) => node.attributes.has(j))) omit(report, "jumps")
      const bpm = numberOf(node.attributes.get("tempo") ?? "", 1, 100_000)
      if (bpm !== null) tempo(at + offsetOf(node), bpm)
      else if (node.attributes.has("tempo")) omit(report, "metronome")
      return node.attributes.has("tempo")
    }
    const readDirection = (node: XmlNode) => {
      const at = Math.max(0, pos + offsetOf(node)), sound = child(node, "sound"), staff = staffOf(node), exact = percentVelocity(sound?.attributes.get("dynamics") ?? ""), before = loud.length
      for (const { name, text, children, attributes } of childrenOf(node, "direction-type").flatMap((d) => d.children)) {
        if (name === "rehearsal") bar.sections.push({ at, value: text })
        else if (name === "dynamics") {
          const marks = children.map((c) => loudMarks(c.name, at, staff, exact)).find((m) => m !== null)
          if (marks) loud.push(...marks)
          else omit(report, "marks")
        } else if (name === "segno" || name === "coda") {
          if (!sound || !JUMPS.some((j) => sound.attributes.has(j))) omit(report, "jumps")
        } else if (!COVERED.has(name) && attributes.get("type") !== "stop") omit(report, "marks")
      }
      if (exact !== null && loud.length === before) loud.push({ at, staff, value: exact, accent: false })
      if (sound && readSound(sound, at)) return
      for (const mark of childrenOf(node, "direction-type").flatMap((d) => childrenOf(d, "metronome"))) {
        const bpm = metronomeBpm(mark)
        if (bpm === null) omit(report, "metronome")
        else tempo(at, bpm)
      }
    }
    const readAttributes = (node: XmlNode) => {
      const own = numberOf(textIn(node, "divisions"), 0.001, 1e6), time = child(node, "time"), signs = child(node, "key")
      if (own !== null) divisions = own
      for (const move of childrenOf(node, "transpose")) {
        const staff = move.attributes.get("number") ?? ""
        if (staff === "") shifts.clear()
        shifts.set(staff, Math.round(numberOf(textIn(move, "chromatic"), -48, 48) ?? 0) + 12 * (wholeOf(textIn(move, "octave-change"), -5, 5) ?? 0))
      }
      if (time) {
        bar.time = timeOf(time)
        if (bar.time) nominal = (bar.time.num * PPQ * 4) / bar.time.den
        else change(report, "times")
      }
      if (signs && !info.drums) bar.tonality = tonalityName(signs, shiftOf(signs.attributes.get("number") ?? "1"))
    }
    const readBarline = (node: XmlNode) => {
      const repeat = child(node, "repeat")?.attributes, ending = child(node, "ending")?.attributes
      if (repeat?.get("direction") === "forward") bar.repeat.forward = true
      else if (repeat?.get("direction") === "backward") bar.repeat.times = wholeOf(repeat.get("times") ?? "", 1, 1_000) ?? 2
      if (ending?.get("type") === "start") {
        const numbers = (ending.get("number") ?? "").split(/[\s,]+/).flatMap((x) => wholeOf(x, 1, 99) ?? [])
        if (numbers.length > 0) bar.repeat.ending = numbers.slice(0, 99)
      } else if (ending) bar.repeat.endingStop = true
    }

    for (const node of measure.children) {
      if (node.name === "note") {
        if (child(node, "grace")) {
          omit(report, "grace")
          continue
        }
        const whole = child(node, "rest")?.attributes.get("measure") === "yes", length = whole ? Math.min(nominal, ticks(textIn(node, "duration"))) : ticks(textIn(node, "duration"))
        const at = child(node, "chord") ? last : pos
        if (!child(node, "chord")) {
          last = pos
          pos += length
        }
        reach(at + length)
        if (child(node, "rest")) continue
        countExtras(node, report)
        if (child(node, "cue")) omit(report, "cue")
        else {
          const note = readNote(node, at, length, info, shiftOf(staffOf(node)), report)
          if (note) bar.notes.push(note)
        }
      } else if (node.name === "backup") pos = Math.max(0, pos - ticks(textIn(node, "duration")))
      else if (node.name === "forward") {
        pos += ticks(textIn(node, "duration"))
        reach(pos)
      } else if (node.name === "attributes") readAttributes(node)
      else if (node.name === "direction") readDirection(node)
      else if (node.name === "sound") {
        const exact = percentVelocity(node.attributes.get("dynamics") ?? "")
        if (exact !== null) loud.push({ at: pos, staff: "1", value: exact, accent: false })
        readSound(node, pos)
      }
      else if (node.name === "barline") readBarline(node)
      else if (node.name === "harmony") {
        const name = chordName(node, shiftOf(staffOf(node)))
        if (name === null) omit(report, "chord_names")
        else bar.chords.push({ at: Math.max(0, pos + offsetOf(node)), value: name })
      } else if (node.name === "figured-bass") omit(report, "marks")
    }
    held = applyLoudness(bar.notes, loud, held)
    return bar
  })
}
