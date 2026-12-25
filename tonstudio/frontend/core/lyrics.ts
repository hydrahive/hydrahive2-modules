// Liedtext mit Marken wie [Verse 1], jede allein in ihrer Zeile (SPEC.md §5.2). Reine Funktionen.
import type { Section } from "../types"

/** So viele Zeichen Liedtext nimmt der Server an (`MAX_LYRICS` in export_orders.py), für den Song wie für das Export-Paket. */
export const MAX_LYRICS = 100_000
/** Länge von `Section.lyrics_section` in song_model.py, in Zeichen */
export const MAX_MARK = 80

export interface LyricsBlock {
  /** Darauf zeigt `Section.lyrics_section`. Eindeutig im Text, `null` vor der ersten Marke */
  mark: string | null
  /** Was in den Klammern steht. Bei gleichen Marken ab der zweiten mit Nummer: „Chorus #2“ */
  name: string
  /** Zeile der Marke, wie sie geschrieben ist */
  head: string | null
  /** Zeilen darunter, wie sie geschrieben sind */
  lines: string[]
}

const MARKER = /^\s*\[([^[\]]+)\]\s*$/
/** Name der Marke in dieser Zeile, `null`: Es ist keine. */
export const markerName = (line: string): string | null => MARKER.exec(line)?.[1].trim() || null

/** Schreibweise zum Vergleichen: „Verse  1“ und „verse 1“ sind dieselbe Marke. */
export const plainName = (name: string): string => name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase()
const cut = (text: string, most: number) => [...text].slice(0, most).join("")
export const cutMark = (mark: string): string => cut(mark, MAX_MARK)

/** Zerlegt den Text nach Marken. `joinLyrics` ergibt wieder genau denselben Text. */
export function splitLyrics(text: string): LyricsBlock[] {
  const blocks: LyricsBlock[] = [{ mark: null, name: "", head: null, lines: [] }], taken = new Set<string>()
  // Zuletzt vergebene Nummer: Von vorn gezählt stünde die Seite bei tausenden gleichen Marken sekundenlang.
  const last = new Map<string, number>()
  for (const line of text.split("\n")) {
    const name = markerName(line)
    if (name === null) { blocks[blocks.length - 1].lines.push(line); continue }
    const plain = plainName(name)
    let mark = cutMark(plain), n = 1
    if (taken.has(mark)) {
      const stem = cut(plain, MAX_MARK - 6)
      n = last.get(stem) ?? 1
      while (taken.has(mark)) mark = `${stem} #${++n}`
      last.set(stem, n)
    }
    taken.add(mark)
    blocks.push({ mark, name: n > 1 ? `${name} #${n}` : name, head: line, lines: [] })
  }
  return blocks[0].lines.length === 0 ? blocks.slice(1) : blocks
}

export const joinLyrics = (blocks: readonly Pick<LyricsBlock, "head" | "lines">[]): string =>
  blocks.flatMap(({ head, lines }) => (head === null ? lines : [head, ...lines])).join("\n")

// Vor-Refrain steht vor Refrain, sonst fände der ihn mit.
const KINDS: readonly (readonly [Section["kind"], RegExp])[] = [
  ["prechorus", /pre[- ]?chorus|(?:vor|pre)[- ]?refrain/], ["chorus", /chorus|refrain|hook|kehrvers/], ["verse", /\bvers(?:e|es)?\b|strophe/], ["bridge", /bridge|brücke|middle (?:8|eight)|zwischenteil/],
  ["solo", /solo|instrumental|zwischenspiel|interlude/], ["intro", /intro|vorspiel|einleitung/], ["outro", /outro|nachspiel|schluss|ending|coda|\bende?\b/],
]
/** Art eines Abschnitts nach seinem Namen, deutsch oder englisch, `null`: nicht zu erkennen */
export const kindOfName = (name: string): Section["kind"] | null => KINDS.find(([, words]) => words.test(plainName(name)))?.[0] ?? null
/** „Verse 2“ und „2. Strophe“: 2 */
export function numberOfName(name: string): number | null {
  const found = /\d{1,3}/.exec(name)
  return found && Number(found[0])
}

/** „Verse 3“: die nächste freie Nummer im Text */
export function nextVerse(blocks: readonly LyricsBlock[]): string {
  const used = blocks.filter((b) => kindOfName(b.name) === "verse").map((b) => numberOfName(b.name) ?? 1)
  return `Verse ${Math.max(0, ...used) + 1}`
}

/** Wird dieser gespeicherte Text in dem Auftrag unverändert gesungen? Er muss dort als ganze Zeilen stehen. */
export const singsLyrics = (prompt: string, text: string): boolean => text.trim() !== "" && `\n${prompt}\n`.includes(`\n${text.trim()}\n`)

/** Wo und wie eine Marke hineinkommt: in die leere Zeile am Cursor, sonst mit Abstand unter die angefangene. */
export function insertMarker(text: string, cursor: number, name: string): { at: number; piece: string } {
  const from = text.lastIndexOf("\n", cursor - 1) + 1, next = text.indexOf("\n", cursor), end = next < 0 ? text.length : next
  return text.slice(from, end).trim() === "" ? { at: end, piece: `[${name}]\n` } : { at: end, piece: `\n\n[${name}]\n` }
}
