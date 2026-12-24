// Passt ein Loop zu seinen Takten? Gerechnet mit Tempo und Taktart am Songanfang, wie der Vorschlag. Reine Funktion.
import { PPQ, tempoClock } from "../../core/time"
import { LOOP_STRETCH } from "../../edit/loops"
import type { AudioLoop, Song } from "../../types"

export interface LoopFit {
  /** `cut`: am Ende der Takte abgeschnitten, `gap`: am Ende still */
  kind: "exact" | "faster" | "slower" | "cut" | "gap"
  /** Um so viel Prozent schneller oder langsamer */
  percent: number
}
/** `null`: Die Länge der Datei ist nicht bekannt. */
export function loopFit(song: Song, { start_s, end_s, bars }: AudioLoop, duration: number | null): LoopFit | null {
  const seconds = Math.min(end_s ?? Infinity, duration ?? Infinity) - start_s
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  const { num, den } = song.signature_map[0] ?? { num: 4, den: 4 }
  const off = seconds / (bars * tempoClock(song.tempo_map).toSeconds((num * PPQ * 4) / den)) - 1
  const percent = Math.round(Math.abs(off) * 1000) / 10
  if (Math.abs(off) > LOOP_STRETCH + 1e-6) return { kind: off > 0 ? "cut" : "gap", percent }
  return { kind: percent === 0 ? "exact" : off > 0 ? "faster" : "slower", percent }
}
