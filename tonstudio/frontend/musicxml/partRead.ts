// Eine Stimme aus MusicXML, Takt für Takt, noch so, wie sie geschrieben steht. Reine Funktionen bis auf den Bericht.
import { MusicXmlError } from "./errors"
import { countExtras, readNote, type ReadNote } from "./noteRead"
import type { RepeatMarks } from "./repeats"
import { change, omit, type MusicXmlReport } from "./report"
import type { PartInfo } from "./sounds"
import { chordName, DEFAULT_VELOCITY, DYNAMICS, metronomeBpm, numberOf, percentVelocity, tonalityName, wholeOf } from "./values"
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

const JUMPS = ["dacapo", "dalsegno", "tocoda", "fine", "segno", "coda"]

/** Liest alle Takte einer Stimme. Notenwerte, Transponieren und Lautstärke gelten über Taktstriche hinweg, bis etwas anderes dasteht. */
export function readPart(part: XmlNode, info: PartInfo, report: MusicXmlReport): ReadBar[] {
  let divisions = 0, shift = 0, velocity = DEFAULT_VELOCITY, nominal = 4 * PPQ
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
      const loud = node.attributes.get("dynamics"), bpm = numberOf(node.attributes.get("tempo") ?? "", 1, 100_000)
      if (loud !== undefined) velocity = percentVelocity(loud) ?? velocity
      if (bpm !== null) tempo(at + offsetOf(node), bpm)
      else if (node.attributes.has("tempo")) omit(report, "metronome")
      return node.attributes.has("tempo")
    }
    const readDirection = (node: XmlNode) => {
      const at = Math.max(0, pos + offsetOf(node)), sound = child(node, "sound")
      for (const { name, text, children } of childrenOf(node, "direction-type").flatMap((d) => d.children)) {
        if (name === "rehearsal") bar.sections.push({ at, value: text })
        else if (name === "dynamics") {
          const known = children.find((c) => Object.hasOwn(DYNAMICS, c.name))
          if (known) velocity = DYNAMICS[known.name]
          else omit(report, "marks")
        } else if (name === "segno" || name === "coda") {
          if (!sound || !JUMPS.some((j) => sound.attributes.has(j))) omit(report, "jumps")
        } else if (name !== "metronome") omit(report, "marks")
      }
      if (sound && readSound(sound, at)) return
      for (const mark of childrenOf(node, "direction-type").flatMap((d) => childrenOf(d, "metronome"))) {
        const bpm = metronomeBpm(mark)
        if (bpm === null) omit(report, "metronome")
        else tempo(at, bpm)
      }
    }
    const readAttributes = (node: XmlNode) => {
      const own = numberOf(textIn(node, "divisions"), 0.001, 1e6), move = child(node, "transpose"), time = child(node, "time"), signs = child(node, "key")
      if (own !== null) divisions = own
      if (move) shift = Math.round(numberOf(textIn(move, "chromatic"), -48, 48) ?? 0) + 12 * (wholeOf(textIn(move, "octave-change"), -5, 5) ?? 0)
      if (time) {
        bar.time = timeOf(time)
        if (bar.time) nominal = (bar.time.num * PPQ * 4) / bar.time.den
        else change(report, "times")
      }
      if (signs && !info.drums) bar.tonality = tonalityName(signs, shift)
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
          const note = readNote(node, at, length, info, shift, velocity, report)
          if (note) bar.notes.push(note)
        }
      } else if (node.name === "backup") pos = Math.max(0, pos - ticks(textIn(node, "duration")))
      else if (node.name === "forward") {
        pos += ticks(textIn(node, "duration"))
        reach(pos)
      } else if (node.name === "attributes") readAttributes(node)
      else if (node.name === "direction") readDirection(node)
      else if (node.name === "sound") readSound(node, pos)
      else if (node.name === "barline") readBarline(node)
      else if (node.name === "harmony") {
        const name = chordName(node, shift)
        if (name === null) omit(report, "chord_names")
        else bar.chords.push({ at: Math.max(0, pos + offsetOf(node)), value: name })
      } else if (node.name === "figured-bass") omit(report, "marks")
    }
    return bar
  })
}
