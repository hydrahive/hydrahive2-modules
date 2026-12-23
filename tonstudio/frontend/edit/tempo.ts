// Tempo- und Taktwechsel als reine Funktionen für `useStudio.change`. Ein Eintrag gilt bis zum nächsten, seine Stelle ist
// der Schlüssel. Der erste bei 0 bleibt immer, ihm folgen `bpm` und `time_signature` des Songs. Ändert sich nichts, kommt
// derselbe Song zurück. Am nächsten Eintrag springt das Tempo, oder es läuft als Rampe gleichmäßig dorthin.
//
// Audio-Clips stehen in Sekunden. Ändert sich das Tempo, behalten sie ihre Songstelle (Takt und Schlag) und rücken in
// Sekunden mit. Länge und Klang bleiben, denn Dehnen kommt erst in Paket K. Ein Clip über einen Tempowechsel hinweg
// läuft also nur an seinem Anfang im Takt. Nahtlos fortgesetzte Clips (geschnittene Aufnahmen) rücken gemeinsam mit dem
// ersten, sonst entstünde an der Schnittstelle eine Lücke.
import { barAt } from "../core/bars"
import { tempoClock, tempoIndex } from "../core/time"
import type { Clip, SignaturePoint, Song, TempoPoint } from "../types"
import { withinLimits } from "./limits"
import { clamp } from "./parts"
import { movePoint, putPoint, removePoint, songTick } from "./points"

/** Grenzen: das Format erlaubt mehr als 0 bis 400 (backend/song_model_midi.py), unter 1 steht der Song praktisch. */
export const MIN_BPM = 1
export const MAX_BPM = 400
const MAX_NUM = 99
const DENOMINATORS = [1, 2, 4, 8, 16, 32, 64]
/** Sekunden: Weniger ist Rechenungenauigkeit, der Clip bleibt dann dasselbe Objekt. */
const SAME_TIME = 1e-9
/** Sekunden: So nah liegen geschnittene Clips aneinander, wie in arrange.ts */
const SEAM = 1e-6

function withTempo(song: Song, tempo_map: TempoPoint[]): Song {
  if (tempo_map === song.tempo_map) return song
  const next = withinLimits({ ...song, tempo_map, bpm: tempo_map[0].bpm })
  const [before, after] = [tempoClock(song.tempo_map), tempoClock(tempo_map)]
  let changed = false
  const tracks = next.tracks.map((t) => {
    if (t.kind !== "audio") return t
    const clips = moveClips(t.clips, (seconds) => after.toSeconds(before.toTicks(seconds)))
    if (clips.every((c, i) => c === t.clips[i])) return t
    changed = true
    return { ...t, clips }
  })
  return changed ? { ...next, tracks } : next
}

function moveClips(clips: Clip[], toNew: (seconds: number) => number): Clip[] {
  const starts = new Map<Clip, number>()
  let last: Clip | undefined
  for (const clip of [...clips].sort((a, b) => a.t_start - b.t_start)) {
    const joined = last && last.source_rel === clip.source_rel && Math.abs(last.src_end - clip.src_start) <= SEAM
      && Math.abs(last.t_start + last.src_end - last.src_start - clip.t_start) <= SEAM
    starts.set(clip, last && joined ? starts.get(last)! + clip.t_start - last.t_start : toNew(clip.t_start))
    last = clip
  }
  return clips.map((clip) => {
    const t_start = starts.get(clip)!
    return Math.abs(t_start - clip.t_start) <= SAME_TIME ? clip : { ...clip, t_start }
  })
}

/**
 * Setzt oder ändert das Tempo ab `tick` bis zum nächsten Wechsel. BPM zählt Viertel. Gleiches Tempo wie davor ist erlaubt.
 * Eine Rampe an dieser Stelle bleibt. Ein neuer Wechsel mitten in einer Rampe wird ihr neues Ziel, danach gilt er fest.
 */
export function setTempo(song: Song, tick: number, bpm: number): Song {
  const at = songTick(tick)
  if (at === null || !Number.isFinite(bpm)) return song
  return withTempo(song, putPoint(song.tempo_map, { tick: at, bpm: clamp(bpm, MIN_BPM, MAX_BPM) }))
}

/**
 * Rampe vom Wechsel bei `tick` zum nächsten ein- oder ausschalten. Ausgeschaltet springt das Tempo dort wieder. Am letzten
 * Wechsel wirkt sie erst, wenn einer folgt. Ohne Wechsel an dieser Stelle passiert nichts.
 */
export function setTempoRamp(song: Song, tick: number, on: boolean): Song {
  const point = song.tempo_map.find((p) => p.tick === tick)
  if (!point || !!point.ramp === on) return song
  const { ramp: _, ...jump } = point
  return withTempo(song, song.tempo_map.map((p) => (p !== point ? p : on ? { ...jump, ramp: true } : jump)))
}

/**
 * Getipptes Tempo: gilt für den Abschnitt, in dem `tick` liegt, bis zum nächsten Wechsel. Ein Schlag ist eine Zählzeit wie
 * beim Klick: ein Viertel bei 4/4, ein Achtel bei 6/8. Auf einer Rampe ändert sich ihr Anfangstempo, Rampe und Ziel
 * bleiben. So ergibt jeder Schlag dasselbe, egal wie weit die Wiedergabe schon ist, und hinter der Rampe bleibt alles.
 */
export function setTappedTempo(song: Song, tick: number, rate: number): Song {
  const { den } = barAt(song.signature_map, tick).signature
  const bpm = clamp(Math.round((rate * 4) / den), MIN_BPM, MAX_BPM)
  return setTempo(song, song.tempo_map[tempoIndex(song.tempo_map, tick)]?.tick ?? 0, bpm)
}

/** Der erste Wechsel lässt sich nicht verschieben, und auf Tick 0 verschiebt sich keiner. Am Ziel wird ersetzt. */
export function moveTempo(song: Song, from: number, to: number): Song {
  const at = songTick(to)
  return at === null || at === 0 || from === 0 ? song : withTempo(song, movePoint(song.tempo_map, from, at))
}

/** Das Tempo davor gilt dann weiter. Der erste Eintrag bleibt. */
export const deleteTempo = (song: Song, tick: number): Song => (tick === 0 ? song : withTempo(song, removePoint(song.tempo_map, tick)))

const sameSignature = (a: Pick<SignaturePoint, "num" | "den">, b: Pick<SignaturePoint, "num" | "den">) => a.num === b.num && a.den === b.den

function withSignatures(song: Song, signature_map: SignaturePoint[]): Song {
  if (signature_map === song.signature_map) return song
  const [{ num, den }] = signature_map
  return withinLimits({ ...song, signature_map, time_signature: `${num}/${den}` })
}

/** Nächster Taktstrich, gezählt ohne den Wechsel bei `without`: Ein Taktwechsel beginnt immer einen neuen Takt. */
function nearestBar(map: readonly SignaturePoint[], tick: number, without?: number): number {
  const { start, next } = barAt(map.filter((p) => p.tick !== without), tick)
  return tick - start < next - tick ? start : next
}

/**
 * Setzt oder ändert den Takt ab `tick` bis zum nächsten Wechsel. Ein neuer Wechsel rastet auf den nächsten Taktstrich
 * ein. Spätere Wechsel bleiben an ihrer Stelle, der Takt davor kann dadurch kürzer ausfallen. Noten bleiben, wo sie sind.
 */
export function setSignature(song: Song, tick: number, num: number, den: number): Song {
  const at = songTick(tick)
  if (at === null || !Number.isInteger(num) || num < 1 || num > MAX_NUM || !DENOMINATORS.includes(den)) return song
  const exists = song.signature_map.some((p) => p.tick === at)
  const bar = exists ? at : songTick(nearestBar(song.signature_map, at))
  if (bar === null) return song
  // Gilt dieser Takt dort schon, braucht es keinen Eintrag.
  if (!exists && sameSignature(barAt(song.signature_map, bar).signature, { num, den })) return song
  return withSignatures(song, putPoint(song.signature_map, { tick: bar, num, den }))
}

/** Rastet auf den nächsten Taktstrich ein. Der erste Wechsel bleibt, auf Tick 0 verschiebt sich keiner. */
export function moveSignature(song: Song, from: number, to: number): Song {
  const at = songTick(to)
  if (at === null || from === 0 || !song.signature_map.some((p) => p.tick === from)) return song
  const bar = songTick(nearestBar(song.signature_map, at, from))
  return !bar ? song : withSignatures(song, movePoint(song.signature_map, from, bar))
}

/** Der Takt davor gilt dann weiter. Der erste Eintrag bleibt. */
export const deleteSignature = (song: Song, tick: number): Song =>
  tick === 0 ? song : withSignatures(song, removePoint(song.signature_map, tick))
