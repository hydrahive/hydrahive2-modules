// Zeiten eines Audio-Clips. Mit `tempo` läuft sein Ausschnitt schneller oder langsamer, auf der Zeitachse ist er dann kürzer oder
// länger als in der Datei. Wer eine Dauer oder eine Stelle braucht, fragt hier und rechnet nicht selbst mit `src_end - src_start`.
import type { Clip } from "../types"

/** Grenzen wie `CLIP_TEMPO` in backend/song_model.py */
export const CLIP_TEMPO = [0.5, 2] as const
/** So nah liegen zwei Teile nahtlos aneinander, wie beim Umbau des Songablaufs */
export const SEAM_S = 1e-4

export const tempoOf = (c: Clip): number => c.tempo ?? 1
/** Dauer auf der Zeitachse in Sekunden */
export const lengthOf = (c: Clip): number => (c.src_end - c.src_start) / tempoOf(c)
export const clipEnd = (c: Clip): number => (c.tempo === undefined ? c.t_start + c.src_end - c.src_start : c.t_start + lengthOf(c))
/** Stelle in der Datei, die an der Songstelle `second` klingt */
export const sourceAt = (c: Clip, second: number): number =>
  (c.tempo === undefined ? c.src_start + second - c.t_start : c.src_start + (second - c.t_start) * c.tempo)

const near = (a: number, b: number) => Math.abs(a - b) <= SEAM_S
/** Setzt der zweite Clip denselben Klang ohne Lücke fort, gleich in welchem Tempo? */
export const continues = (a: Clip, b: Clip): boolean => a.source_rel === b.source_rel && near(clipEnd(a), b.t_start) && near(a.src_end, b.src_start)
/** Lassen sich beide zu einem Clip verbinden? */
export const seamless = (a: Clip, b: Clip): boolean => continues(a, b) && tempoOf(a) === tempoOf(b)
