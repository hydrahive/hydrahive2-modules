// Songablauf als reine Funktionen für `useStudio.change`. Ändert sich nichts, kommt derselbe Song zurück. Passt das
// Ergebnis nicht in die Grenzen des Song-Formats, wirft die Funktion einen `EditError`.
// Anlegen, Grenzen ziehen und Markierung löschen ändern nur die Markierungen. Verschieben, Verdoppeln und Löschen nehmen
// den Inhalt aller Spuren mit (arrange.ts).
import type { Section, Song } from "../types"
import { rearrange } from "./arrange"
import { MAX_TICK, withinLimits } from "./limits"
import { clamp, freshIds, whole } from "./parts"

/** Grenze aus backend/song_model.py, in Zeichen, nicht in UTF-16-Einheiten */
const MAX_NAME = 80
const shortName = (name: string) => [...name].slice(0, MAX_NAME).join("")

export interface Bounds {
  tick_start: number
  tick_end: number
}
export type NewSection = Bounds & Partial<Pick<Section, "name" | "kind">>

const find = (song: Song, id: string) => song.sections.find((s) => s.id === id)
const sectionId = (song: Song) => freshIds("s", song.sections.map((s) => s.id))
const byStart = (sections: Section[]) => sections.sort((a, b) => a.tick_start - b.tick_start)

function patchSection(song: Song, id: string, patch: Partial<Section>): Song {
  const section = find(song, id)
  if (!section || (Object.keys(patch) as (keyof Section)[]).every((k) => patch[k] === section[k])) return song
  return { ...song, sections: song.sections.map((s) => (s === section ? { ...s, ...patch } : s)) }
}

/** Abschnitte überlappen sich nicht: Der neue Bereich schneidet andere zurück, ganz verdeckte verschwinden. */
function makeRoom(sections: Section[], { tick_start, tick_end }: Bounds, newId: () => string): Section[] {
  return sections.flatMap((s) => {
    if (s.tick_end <= tick_start || s.tick_start >= tick_end) return [s]
    const front = s.tick_start < tick_start ? [{ ...s, tick_end: tick_start }] : []
    const back = s.tick_end > tick_end ? [{ ...s, id: front.length > 0 ? newId() : s.id, tick_start: tick_end }] : []
    return [...front, ...back]
  })
}

/** Mitten in einem vorhandenen Abschnitt teilt der neue ihn in davor und danach. */
export function addSection(song: Song, { tick_start, tick_end, name = "", kind = "other" }: NewSection): Song {
  const bounds = { tick_start: clamp(whole(tick_start), 0, MAX_TICK), tick_end: clamp(whole(tick_end), 0, MAX_TICK) }
  if (bounds.tick_end <= bounds.tick_start) return song
  const newId = sectionId(song)
  const added: Section = { id: newId(), name: shortName(name), kind, ...bounds, lyrics_section: null }
  return withinLimits({ ...song, sections: byStart([...makeRoom(song.sections, bounds, newId), added]) })
}

export const renameSection = (song: Song, id: string, name: string): Song => patchSection(song, id, { name: shortName(name) })
export const setSectionKind = (song: Song, id: string, kind: Section["kind"]): Song => patchSection(song, id, { kind })

/** Zieht Anfang und/oder Ende. Der Inhalt bleibt, wo er ist. Nachbarn weichen zurück. */
export function resizeSection(song: Song, id: string, to: Partial<Bounds>): Song {
  const section = find(song, id)
  if (!section) return song
  const pick = (value: number | undefined, old: number) => (value !== undefined && Number.isFinite(value) ? Math.round(value) : old)
  const tick_start = clamp(pick(to.tick_start, section.tick_start), 0, MAX_TICK - 1)
  const tick_end = clamp(pick(to.tick_end, section.tick_end), 0, MAX_TICK)
  if (tick_end <= tick_start || (tick_start === section.tick_start && tick_end === section.tick_end)) return song
  const bounds = { tick_start, tick_end }
  const others = makeRoom(song.sections.filter((s) => s !== section), bounds, sectionId(song))
  return withinLimits({ ...song, sections: byStart([...others, { ...section, ...bounds }]) })
}

/**
 * Verschiebt einen Abschnitt mit Inhalt: Er wird ausgeschnitten und an der Songstelle `to` eingefügt, der Rest rückt
 * zusammen. `to` zählt auf der Zeitachse vor dem Verschieben: vor einen Abschnitt ist dessen Anfang, ans Ende das Ende des
 * letzten. Mitten in einem anderen Abschnitt gilt dessen nähere Grenze. Lücken bleiben, wo sie sind.
 */
export function moveSection(song: Song, id: string, to: number): Song {
  const section = find(song, id)
  if (!section || !Number.isFinite(to)) return song
  const { tick_start: start, tick_end: end } = section
  let target = clamp(Math.round(to), 0, MAX_TICK)
  const hit = song.sections.find((s) => s !== section && s.tick_start < target && target < s.tick_end
    && !(s.tick_start <= start && end <= s.tick_end))
  if (hit) target = target - hit.tick_start < hit.tick_end - target ? hit.tick_start : hit.tick_end
  if (target >= start && target <= end) return song
  return rearrange(song, target < start
    ? [{ from: 0, to: target }, { from: start, to: end }, { from: target, to: start }, { from: end, to: Infinity }]
    : [{ from: 0, to: start }, { from: end, to: target }, { from: start, to: end }, { from: target, to: Infinity }])
}

/** Fügt eine Kopie mit Inhalt direkt dahinter ein. Die kopierten Blöcke sind Geister-Kopien, `releaseParts` löst sie. */
export function duplicateSection(song: Song, id: string): Song {
  const section = find(song, id)
  return section ? rearrange(song, [{ from: 0, to: section.tick_end }, { from: section.tick_start, to: Infinity }]) : song
}

/** Löscht einen Abschnitt mit Inhalt, die Zeit dahinter rückt auf. */
export function deleteSection(song: Song, id: string): Song {
  const section = find(song, id)
  return section ? rearrange(song, [{ from: 0, to: section.tick_start }, { from: section.tick_end, to: Infinity }]) : song
}

/** Löscht nur die Markierung, der Inhalt bleibt. */
export const removeSectionMarker = (song: Song, id: string): Song =>
  find(song, id) ? { ...song, sections: song.sections.filter((s) => s.id !== id) } : song
