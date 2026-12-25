// Welcher Abschnitt des Songs welchen Teil des Liedtexts singt (`Section.lyrics_section`). Reine Funktionen.
import { cutMark, kindOfName, numberOfName, plainName, type LyricsBlock } from "../core/lyrics"
import type { Section, Song } from "../types"

/** Je Abschnitt (ID) die Marke, `null`: keine */
export type LyricsLinks = Readonly<Record<string, string | null>>

/** Diese Teile kehren meist mit demselben Text wieder. */
const RETURNING: readonly (Section["kind"] | null)[] = ["chorus", "prechorus"]

/**
 * Schlägt für jeden Abschnitt eine Marke vor: gleicher Name, dann gleiche Art und Nummer, dann die nächste freie derselben
 * Art. Gibt es nur einen Refrain im Text, singen ihn alle Refrains. Was schon zugeordnet ist, bleibt.
 */
export function suggestLinks(sections: readonly Section[], blocks: readonly LyricsBlock[]): Record<string, string | null> {
  const marks = blocks.flatMap(({ mark, name }) => (mark === null ? [] : [{ mark, name: plainName(name), kind: kindOfName(name), number: numberOfName(name.replace(/ #\d+$/, "")) }]))
  type Mark = (typeof marks)[number]
  const parts = [...sections].sort((a, b) => a.tick_start - b.tick_start)
    .map(({ id, name, kind, lyrics_section }) => ({ id, name: plainName(name), kind: kind === "other" ? kindOfName(name) : kind, number: numberOfName(name), lyrics_section }))
  type Part = (typeof parts)[number]
  const found = new Map<string, Mark>(), used = new Set<Mark>()
  const pass = (fits: (part: Part, mark: Mark) => boolean) => {
    for (const part of parts) {
      const mark = found.has(part.id) ? undefined : marks.find((m) => !used.has(m) && fits(part, m))
      if (mark) { found.set(part.id, mark); used.add(mark) }
    }
  }
  for (const part of parts) {
    const own = marks.find((m) => m.mark === part.lyrics_section)
    if (own) { found.set(part.id, own); used.add(own) }
  }
  const sameKind = (part: Part, mark: Mark) => part.kind !== null && part.kind === mark.kind
  pass((part, mark) => part.name !== "" && part.name === mark.name)
  pass((part, mark) => sameKind(part, mark) && part.number !== null && part.number === mark.number)
  // „Strophe 3“ singt nicht „Verse 1“, nur weil sie noch frei ist.
  pass((part, mark) => sameKind(part, mark) && (part.number === null || mark.number === null))
  for (const part of parts) {
    if (found.has(part.id) || !RETURNING.includes(part.kind)) continue
    const same = marks.findLast((m) => part.name !== "" && m.name === part.name) ?? marks.findLast((m) => sameKind(part, m))
    if (same) found.set(part.id, same)
  }
  return Object.fromEntries(parts.map(({ id }) => [id, found.get(id)?.mark ?? null]))
}

/** Setzt mehrere Zuordnungen auf einmal. Abschnitte, die nicht dabei sind, bleiben, wie sie sind. */
export function linkLyrics(song: Song, links: LyricsLinks): Song {
  let same = true
  const sections = song.sections.map((s) => {
    const wanted = Object.hasOwn(links, s.id) ? links[s.id] : s.lyrics_section
    const lyrics_section = wanted === null ? null : cutMark(wanted) || null
    if (lyrics_section === s.lyrics_section) return s
    same = false
    return { ...s, lyrics_section }
  })
  return same ? song : { ...song, sections }
}
