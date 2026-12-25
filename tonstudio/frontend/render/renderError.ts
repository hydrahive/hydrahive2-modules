// Fehler des Render-Programms. Nach außen gehen nur der Code und die Stelle im Auftrag, nie Texte oder Pfade daraus: Beides kann
// aus fremden Dateien stammen.

export type RenderErrorCode =
  /** Kein JSON, falsche Typen oder Werte außerhalb der Grenzen */
  | "job_invalid"
  /** Der Auftrag selbst hat zu viele Bytes */
  | "job_too_large"
  /** Mehr als `MAX_RENDER_S` Sekunden */
  | "too_long"
  /** Im Song steht nichts, was klingen könnte */
  | "empty"
  /** Der Vorschlag passt nicht mehr zum Song. `at` ist hier der Grund, ein Code aus edit/errors.ts. */
  | "proposal_stale"
  /** Diese Klangbank steht nicht in `banks` */
  | "bank_missing"
  /** Sie steht dort, lässt sich aber nicht lesen */
  | "bank_unreadable"
  /** Dieser Klang steht nicht in `sounds` */
  | "sound_missing"
  /** Er steht dort, hat aber nicht so viele Werte wie angegeben */
  | "sound_unreadable"
  /** Alle Klänge zusammen passen nicht in den Speicher */
  | "sounds_too_large"
  /** Ein Clip mit eigenem Tempo ließ sich nicht dehnen */
  | "stretch_failed"
  /** Eine Worklet-Datei fehlt oder ist kaputt */
  | "worklet_failed"
  | "too_many_tracks"
  | "too_many_events"
  /** Das Ergebnis ließ sich nicht schreiben */
  | "output_failed"
  /** Alles andere */
  | "render_failed"

export class RenderError extends Error {
  readonly code: RenderErrorCode
  /** Stelle im Auftrag, etwa `song.tracks[4].clips[1]`. Nur eigene Wörter und Zahlen. */
  readonly at: string | undefined

  constructor(code: RenderErrorCode, at?: string, cause?: unknown) {
    super(at ? `${code} (${at})` : code, { cause })
    this.name = "RenderError"
    this.code = code
    this.at = at
  }
}

/** Codes des Klangmotors, siehe engine/errors.ts */
const FROM_ENGINE: Record<string, RenderErrorCode> = {
  library_unavailable: "worklet_failed",
  soundfont_unavailable: "bank_unreadable",
  sample_unavailable: "sound_unreadable",
  sample_too_large: "sounds_too_large",
  stretch_unavailable: "stretch_failed",
  too_many_tracks: "too_many_tracks",
  too_many_events: "too_many_events",
}

/** Macht aus jedem Fehler einen mit festem Code. */
export function asRenderError(e: unknown, at?: string): RenderError {
  if (e instanceof RenderError) return e
  // Der Klangmotor verpackt den eigentlichen Grund, etwa einen Lesefehler einer Klangbank.
  if (e instanceof Error && e.cause instanceof RenderError) return e.cause
  const code = e instanceof Error && "code" in e && typeof e.code === "string" ? e.code : ""
  return new RenderError(Object.hasOwn(FROM_ENGINE, code) ? FROM_ENGINE[code] : "render_failed", at, e)
}
