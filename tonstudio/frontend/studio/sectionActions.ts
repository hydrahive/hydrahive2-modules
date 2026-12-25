// Befehle für Abschnitte und Songablauf, gleich für Menü, Tasten und Maus. Gerechnet wird in edit/sections.ts.
import {
  addSection, deleteSection, duplicateSection, moveSection, removeSectionMarker, renameSection, resizeSection, setSectionKind, type Bounds,
} from "../edit/sections"
import { linkLyrics, type LyricsLinks } from "../edit/lyricsLinks"
import type { Section, Song } from "../types"
import { editSong, useEditNotice } from "./blockActions"
import { songEnd } from "./facts"
import { grab } from "./history"
import { useStudio } from "./store"
import { barEnd, barStretches } from "./timeline/grid"

export const SECTION_KINDS = ["intro", "verse", "prechorus", "chorus", "bridge", "solo", "outro", "other"] as const satisfies readonly Section["kind"][]
export const SECTION_ACTIONS = ["earlier", "later", "double", "marker", "delete"] as const
export type SectionAction = (typeof SECTION_ACTIONS)[number]

/** Neue Abschnitte ohne Loop-Bereich sind höchstens so viele Takte lang */
const NEW_BARS = 8

/**
 * Wohin ein neuer Abschnitt käme: in den Loop-Bereich, sonst ab dem Takt der Abspielstelle bis zum nächsten Abschnitt oder
 * zum Songende, höchstens acht Takte.
 */
export function newBounds(song: Song, tick: number, loop: { from: number; to: number } | null): Bounds {
  if (loop) return { tick_start: Math.round(loop.from), tick_end: Math.round(loop.to) }
  const bars = barStretches(song.signature_map)
  const inside = song.sections.find((s) => s.tick_start <= tick && tick < s.tick_end)
  const stretch = bars.findLast((b) => b.start <= tick) ?? bars[0]
  const bar = stretch.start + Math.floor((tick - stretch.start) / stretch.length + 1e-6) * stretch.length
  const start = Math.round(Math.max(bar, inside?.tick_start ?? 0))
  let end = start
  for (let i = 0; i < NEW_BARS; i++) end = barEnd(bars, end + 1)
  const next = inside?.tick_end ?? Math.min(...song.sections.map((s) => s.tick_start).filter((t) => t > start))
  const last = barEnd(bars, songEnd(song))
  return { tick_start: start, tick_end: Math.round(Math.min(end, next, last > start ? last : Infinity)) }
}

/** Liefert die ID des neuen Abschnitts. Ohne Loop-Bereich ersetzt er nie still einen, der im selben Takt beginnt. */
export function newSection(tick: number, loop: { from: number; to: number } | null): string | undefined {
  const { song } = useStudio.getState()
  if (!song) return undefined
  const bounds = newBounds(song, tick, loop)
  if (!loop && song.sections.some((s) => s.tick_start === bounds.tick_start)) {
    useEditNotice.setState({ error: null, hint: "section" })
    return undefined
  }
  editSong("section_add", (s) => addSection(s, bounds))
  const next = useStudio.getState().song!
  return next === song ? undefined : next.sections.find((s) => s.tick_start === bounds.tick_start && s.tick_end === bounds.tick_end)?.id
}

export const nameSection = (id: string, name: string): void => editSong("section_rename", (s) => renameSection(s, id, name))
export const kindSection = (id: string, kind: Section["kind"]): void => editSong("section_kind", (s) => setSectionKind(s, id, kind))
/** Ordnet Abschnitten Teile des Liedtexts zu. Auch ein ganzer Vorschlag ist ein Schritt. */
export const linkSections = (links: LyricsLinks): void => editSong("section_lyrics", (s) => linkLyrics(s, links))
export const boundSection = (id: string, to: Partial<Bounds>): void => editSong("section_resize", (s) => resizeSection(s, id, to))

/** Songstelle zu einer Lücke der Ablauf-Liste, gezählt vor dem Verschieben */
export const gapTick = (sections: readonly Section[], gap: number): number =>
  gap < sections.length ? sections[gap].tick_start : sections.at(-1)?.tick_end ?? 0

/** Verschiebt einen Abschnitt mit Inhalt in eine Lücke der Ablauf-Liste, 0 ist vor dem ersten. */
export function dropSection(id: string, gap: number, merge?: string): void {
  const { song } = useStudio.getState()
  const from = song?.sections.findIndex((s) => s.id === id) ?? -1
  // Die Lücken neben dem Abschnitt selbst: Zwischenräume der Zeitachse blieben sonst nicht, wo sie sind
  if (!song || from < 0 || gap < 0 || gap > song.sections.length || gap === from || gap === from + 1) return
  editSong("section_move", (s) => moveSection(s, id, gapTick(s.sections, gap)), merge)
}

/** `held`: Die Taste wird gehalten, dann bleibt es ein Schritt. */
export function runSection(action: SectionAction, id: string, held = false): void {
  const index = useStudio.getState().song?.sections.findIndex((s) => s.id === id) ?? -1
  if (index < 0) return
  if (action === "double") editSong("section_double", (s) => duplicateSection(s, id))
  else if (action === "marker") editSong("section_marker", (s) => removeSectionMarker(s, id))
  else if (action === "delete") editSong("section_delete", (s) => deleteSection(s, id))
  else {
    if (!held) grab(-1)
    dropSection(id, action === "earlier" ? index - 1 : index + 2, `section_move ${id}`)
  }
}
