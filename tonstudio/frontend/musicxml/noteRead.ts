// Eine Note aus MusicXML: Tonhöhe, Anschlag, Haltebogen und was sich nicht übernehmen lässt. Reine Funktionen bis auf den Bericht.
import { change, omit, type MusicXmlReport, type Omitted } from "./report"
import { drumAt, type PartInfo } from "./sounds"
import { percentVelocity, pitchOf, wholeOf } from "./values"
import { child, childrenOf, textIn, type XmlNode } from "./xmlRead"

export interface ReadNote {
  /** Ticks ab Taktanfang, noch mit Nachkommastellen */
  at: number
  length: number
  pitch: number
  /** `null`: Es gilt, was die Lautstärkezeichen sagen (loudness.ts). */
  velocity: number | null
  /** System eines Instruments, ab 1 */
  staff: string
  tieIn: boolean
  tieOut: boolean
}

const NOTATIONS: Record<string, Omitted | null> = {
  tied: null, tuplet: null, slur: "slides", glissando: "slides", slide: "slides", ornaments: "ornaments", arpeggiate: "ornaments", "non-arpeggiate": "ornaments",
}

/** Zählt alles an einer Note, was der Song nicht kennt. */
export function countExtras(node: XmlNode, report: MusicXmlReport): void {
  for (const c of node.children) {
    if (c.name === "lyric") omit(report, "lyrics")
    else if (c.name === "notations") for (const n of c.children) {
      const kind = Object.hasOwn(NOTATIONS, n.name) ? NOTATIONS[n.name] : "marks"
      // Beginn und Ende sind ein Zeichen.
      if (kind && n.attributes.get("type") !== "stop") omit(report, kind, kind === "marks" || kind === "ornaments" ? Math.max(1, n.children.length) : 1)
    }
  }
}

function drumPitch(node: XmlNode, unpitched: XmlNode, { pitches }: PartInfo): number | null {
  const id = child(node, "instrument")?.attributes.get("id"), own = id === undefined ? undefined : pitches.get(id)
  // Bei nur einem Instrument muss die Note es nicht nennen, und die Linie sagt dann nichts über den Klang.
  if (id === undefined && pitches.size === 1) return [...pitches.values()][0]
  return own ?? drumAt(textIn(unpitched, "display-step"), textIn(unpitched, "display-octave")) ?? (pitches.size === 1 ? [...pitches.values()][0] : null)
}

/** System, zu dem eine Note oder Angabe gehört */
export const staffOf = (node: XmlNode): string => `${wholeOf(textIn(node, "staff"), 1, 99) ?? 1}`

/** `null`: Der Ton lässt sich nicht bestimmen, das steht dann im Bericht. `shift`: Halbtöne vom Geschriebenen zum Klang */
export function readNote(node: XmlNode, at: number, length: number, info: PartInfo, shift: number, report: MusicXmlReport): ReadNote | null {
  const unpitched = child(node, "unpitched"), written = child(node, "pitch")
  let pitch: number | null
  if (unpitched) pitch = drumPitch(node, unpitched, info)
  else {
    const exact = written ? pitchOf(written) : null
    pitch = exact === null ? null : Math.round(exact) + shift
    if (exact !== null && !Number.isInteger(exact)) omit(report, "microtones")
  }
  if (pitch === null) {
    omit(report, "unpitched")
    return null
  }
  if (pitch < 0 || pitch > 127) {
    change(report, "out_of_range")
    pitch = pitch < 0 ? ((pitch % 12) + 12) % 12 : 116 + ((pitch - 116) % 12)
  }
  // Fehlt `tie`, zählt der gezeichnete Bogen.
  const own = childrenOf(node, "tie"), ties = own.length > 0 ? own : childrenOf(child(node, "notations"), "tied")
  const has = (type: string) => ties.some((t) => t.attributes.get("type") === type)
  return { at, length, pitch, velocity: percentVelocity(node.attributes.get("dynamics") ?? ""), staff: staffOf(node), tieIn: has("stop"), tieOut: has("start") }
}
