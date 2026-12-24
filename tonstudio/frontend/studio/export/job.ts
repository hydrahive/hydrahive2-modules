// Was ein Export braucht und meldet, einzeln wie als Paket.
import type { Levels } from "../../engine/master"
import type { MissingSource } from "../../engine/samples"
import type { Loop } from "../../engine/timeline"
import type { ExportOrder, Song } from "../../types"

export interface ExportOptions extends Pick<ExportOrder, "name" | "format" | "bits" | "bitrate" | "sample_rate"> {
  /** Eine Datei mit dem Mix oder ein ZIP mit Mix, Einzelspuren, MIDI, Liedtext und Marken. Im Paket gibt es kein MP3. */
  kind: "file" | "package"
  /** Ganzer Song mit Ausklang oder genau der Loop-Bereich */
  range: "song" | "loop"
  /** „wie im Mischpult“ oder „auf Zielwert bringen“ (`master.loudness_lufs`) */
  loudness: "mixer" | "target"
}

/** Was bestellt ist. Es bleibt stehen, bis das Ergebnis weggeklickt ist: Der Dialog darf dazwischen zu sein. */
export interface Asked {
  options: ExportOptions
  songId: string | undefined
  loop: Loop | null
}

/** Was in der Datei steht, bekannt ab dem Hochladen. Im Paket gelten die Werte für den Mix. */
export interface ExportReport extends Levels {
  /** Sekunden */
  duration: number
  gainDb: number
  limited: boolean
  /** Zielwert in LUFS, `null` bei „wie im Mischpult“ */
  target: number | null
  /** Abstand zum Ziel in LU, negativ ist leiser. `null` ohne Ziel oder ohne messbare Lautheit */
  offBy: number | null
  /** `clipped`: Werte über 0 dB, die Datei schneidet sie ab. `between`: nur zwischen den Werten, das kann bei MP3 und am Lautsprecher verzerren. */
  over: "clipped" | "between" | null
  /** Nur im Paket: Zahl der Einzelspuren, und welche davon über 0 dB gehen und abgeschnitten sind */
  stems?: { count: number; clipped: StemAt[] }
}

/** Eine Einzelspur: Name, der leer sein kann, und Platz ab 1 */
export interface StemAt {
  name: string
  n: number
  of: number
}

/** `upload`: der Mix. `stems` gibt es nur im Paket, dort wechseln sich Rechnen und Hochladen ab. */
export type ExportStep = "check" | "render" | "adjust" | "upload" | "stems" | "convert" | "done"
/** `missing`: Dateien fehlen, siehe `missing`. `too_long`: so viel Klang passt auf diesem Gerät nicht in den Speicher. */
export type ExportProblem = "no_song" | "empty" | "no_loop" | "missing" | "too_long" | "silent"
export class ExportError extends Error {
  readonly code: ExportProblem
  constructor(code: ExportProblem) {
    super(code)
    this.code = code
  }
}

export interface Progress {
  step: ExportStep | null
  /** Fortschritt von `render`, `upload` und `stems`, 0 bis 1 */
  share: number
  missing: MissingSource[]
  report: ExportReport | null
  /** Einzelspur, die als nächste ankommt */
  stem: StemAt | null
}

export interface Job extends Asked {
  song: Song
  projectId: string
  /** Fehlende Dateien weglassen, statt nachzufragen */
  despiteMissing: boolean
  signal: AbortSignal
  tell: (progress: Partial<Progress>) => void
}
