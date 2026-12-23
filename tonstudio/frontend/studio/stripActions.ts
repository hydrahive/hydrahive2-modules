// Befehle für Akkorde, Tempo- und Taktwechsel, gleich für Maus, Tasten und Menü. Gerechnet wird in edit/chords.ts,
// edit/tempo.ts und edit/chordDetect.ts.
import { barAt } from "../core/bars"
import { NO_CHORD } from "../edit/arrange"
import { detectChords, type DetectOptions } from "../edit/chordDetect"
import { deleteChord, moveChord, setChord } from "../edit/chords"
import { deleteSignature, deleteTempo, MAX_BPM, MIN_BPM, moveSignature, moveTempo, setSignature, setTempo, setTempoRamp } from "../edit/tempo"
import type { Song } from "../types"
import { editSong, useEditNotice, type EditHint } from "./blockActions"
import { grab } from "./history"
import { useStudio } from "./store"
import { pointAt, pointsOf, pointText, useStrips, type Spot, type StripKind, type Words } from "./strips"

const current = () => useStudio.getState().song
const hint = (name: EditHint) => useEditNotice.setState({ error: null, hint: name })
const pick = (kind: StripKind, tick: number | null) => useStrips.setState({ selected: tick === null ? null : { kind, tick } })

/** Der erste Tempo- und Taktwechsel bleibt immer, er lässt sich nur ändern. */
export const isFixed = ({ kind, tick }: Spot): boolean => kind !== "chords" && tick === 0

/** Zu welchem Song der Hinweis auf Audio-Clips schon kam */
let warned = ""
function afterTempo(before: Song | null): void {
  const song = current()
  if (!song || song === before || song.id === warned || !hasClips(song)) return
  warned = song.id
  hint("audio_tempo")
}
export const hasClips = (song: Song): boolean => song.tracks.some((t) => t.kind === "audio" && t.clips.length > 0)

/** Verschiebt einen Eintrag, für Vorschau und Änderung gleich */
export function moved(song: Song, { kind, tick }: Spot, to: number): Song {
  return kind === "chords" ? moveChord(song, tick, to) : kind === "tempo" ? moveTempo(song, tick, to) : moveSignature(song, tick, to)
}

/** Wo ein Eintrag gelandet ist: Taktwechsel rücken von selbst auf den Taktstrich. */
function landed(before: Song, after: Song, kind: StripKind, wanted: number): number | null {
  const old = new Set(pointsOf(before, kind).map((p) => p.tick))
  return pointsOf(after, kind).find((p) => !old.has(p.tick))?.tick ?? (pointAt(after, { kind, tick: wanted }) ? wanted : null)
}

export function moveSpot(spot: Spot, to: number, merge?: string): void {
  const before = current()
  if (!before) return
  const { kind } = spot
  if (kind === "chords") editSong("chord_move", (s) => moved(s, spot, to), merge)
  else if (kind === "tempo") editSong("tempo_move", (s) => moved(s, spot, to), merge)
  else editSong("signature_move", (s) => moved(s, spot, to), merge)
  const after = current()!
  if (after !== before) pick(kind, landed(before, after, kind, Math.round(to)))
  if (kind === "tempo") afterTempo(before)
}

/**
 * Mit der Tastatur ein Feld weiter. Besetzte Stellen überspringt der Eintrag, sonst löschte er unterwegs andere.
 * `step`: Rasterschritt, Taktwechsel gehen immer von Taktstrich zu Taktstrich. `held`: Die Taste wird gehalten.
 */
export function nudgeSpot(spot: Spot, direction: 1 | -1, step: (tick: number) => number, held: boolean): void {
  const song = current()
  if (!song || isFixed(spot) || !pointAt(song, spot)) return
  const taken = new Set(pointsOf(song, spot.kind).map((p) => p.tick))
  const rest = song.signature_map.filter((p) => p.tick !== spot.tick)
  const next = (tick: number) => {
    if (spot.kind !== "signature") return step(tick)
    const { start, next: end } = barAt(rest, tick)
    return direction > 0 ? end : start < tick ? start : barAt(rest, tick - 1).start
  }
  let to = spot.tick
  do {
    const now = to
    to = next(now)
    if (to < 0 || to === now) return
  } while (taken.has(to))
  if (to === 0 && spot.kind !== "chords") return
  if (!held) grab(-1)
  moveSpot(spot, to, `${spot.kind}_move`)
}

export function deleteSpot(spot: Spot): void {
  const before = current()
  if (!before || isFixed(spot) || !pointAt(before, spot)) return
  const { kind, tick } = spot
  if (kind === "chords") editSong("chord_delete", (s) => deleteChord(s, tick))
  else if (kind === "tempo") editSong("tempo_delete", (s) => deleteTempo(s, tick))
  else editSong("signature_delete", (s) => deleteSignature(s, tick))
  pick(kind, null)
  if (kind === "tempo") afterTempo(before)
}

/** Übernimmt, was getippt wurde: „Am7“, „92,5“ oder „3/4“. Leer oder unverändert bleibt alles, wie es ist. */
export function writeSpot(spot: Spot, text: string, words: Words): void {
  const before = current()
  if (!before || !text) return
  const { kind, tick } = spot
  const old = pointAt(before, spot)
  if (old && pointText(old, words) === text) return pick(kind, tick)
  if (kind === "chords") {
    const name = text === words.noChord ? NO_CHORD : text
    editSong("chord_set", (s) => setChord(s, tick, name))
  } else if (kind === "tempo") {
    const bpm = /^\d+([.,]\d+)?$/.test(text) ? Number(text.replace(",", ".")) : NaN
    if (!(bpm >= MIN_BPM && bpm <= MAX_BPM)) return hint("tempo")
    editSong("tempo_set", (s) => setTempo(s, tick, bpm))
  } else {
    const [, num, den] = /^(\d{1,2})\s*\/\s*(\d{1,2})$/.exec(text) ?? []
    // Der Nenner ist ein Notenwert, also eine Zweierpotenz.
    if (!num || Number(num) < 1 || ![1, 2, 4, 8, 16, 32, 64].includes(Number(den))) return hint("signature")
    editSong("signature_set", (s) => setSignature(s, tick, Number(num), Number(den)))
    if (current() === before) return hint("signature_same")
  }
  const after = current()!
  if (after === before) return
  pick(kind, old ? tick : landed(before, after, kind, tick))
  if (kind === "tempo") afterTempo(before)
}

export function noChordAt(tick: number): void {
  editSong("chord_set", (s) => setChord(s, tick, NO_CHORD))
  pick("chords", tick)
}

/** Tempo eines Eintrags mit den Pfeiltasten, gehalten ein Schritt */
export function changeTempo(tick: number, by: number, held: boolean): void {
  const before = current()
  const point = before?.tempo_map.find((p) => p.tick === tick)
  if (!before || !point) return
  if (!held) grab(-1)
  editSong("tempo_set", (s) => setTempo(s, tick, point.bpm + by), `tempo_set ${tick}`)
  afterTempo(before)
}

/** Rampe oder Sprung vom Eintrag zum nächsten. Am letzten gibt es kein Ziel. */
export function toggleRamp(tick: number): void {
  const before = current()
  const index = before?.tempo_map.findIndex((p) => p.tick === tick) ?? -1
  if (!before || index < 0) return
  if (index === before.tempo_map.length - 1) return hint("ramp")
  editSong("tempo_ramp", (s) => setTempoRamp(s, tick, !before.tempo_map[index].ramp))
  afterTempo(before)
}

/** Nichts Neues gefunden: Klingt dort nichts, ist es kein eindeutiger Akkord, oder steht schon alles da? */
function whyNothing(song: Song, options: DetectOptions): EditHint {
  // Ein Platzhalter wird nur ersetzt, wenn im Bereich Noten klingen.
  const probe = { ...song, chords: [{ tick: Math.max(0, Math.round(options.from ?? 0)), name: "?" }] }
  if (detectChords(probe, { ...options, overwrite: true }) === probe) return "chords_none"
  return detectChords({ ...song, chords: [] }, options).chords.some((c) => c.name !== NO_CHORD) ? "chords_same" : "chords_unclear"
}

export function findChords(options: DetectOptions): void {
  const before = current()
  if (!before) return
  let why: EditHint = "chords_same"
  editSong("chord_detect", (s) => {
    const next = detectChords(s, options)
    if (next === s) why = whyNothing(s, options)
    return next
  })
  if (current() !== before) pick("chords", null)
  else if (useEditNotice.getState().error === null) hint(why)
}
