// Grenzen des Song-Formats, geprüft vor der Änderung: Der Song bleibt dann, wie er war.
const de = {
  parts: "Mehr als {limit} Blöcke passen nicht in einen Song. Bitte vorher Blöcke löschen oder zusammenkleben.",
  patterns: "Mehr als {limit} Patterns passen nicht in einen Song. Geister-Kopien brauchen kein eigenes Pattern.",
  notes: "Mehr als {limit} Noten passen nicht in einen Song. Geister-Kopien und Wiederholungen zählen nur einmal.",
  events: "Mehr als {limit} Regler-Ereignisse passen nicht in einen Song. Geister-Kopien und Wiederholungen zählen nur einmal.",
  tracks: "Mehr als {limit} Spuren passen nicht in einen Song. Bitte vorher eine Spur löschen.",
  sections: "Mehr als {limit} Abschnitte passen nicht in einen Song. Bitte vorher Abschnitte löschen.",
  clips: "Mehr als {limit} Audio-Clips passen nicht in einen Song. Bitte vorher Clips löschen.",
  points: "Mehr als {limit} Akkorde, Tempo- oder Taktwechsel passen nicht in einen Song.",
  loose: "Liedtext, Effekte und Automation sind zusammen zu groß für einen Song (höchstens {limit} Byte).",
  ticks: "So lang darf ein Song nicht werden.",
}
export type EditLimit = keyof typeof de

const en: Record<EditLimit, string> = {
  parts: "A song cannot hold more than {limit} blocks. Please delete or glue some blocks first.",
  patterns: "A song cannot hold more than {limit} patterns. Ghost copies do not need a pattern of their own.",
  notes: "A song cannot hold more than {limit} notes. Ghost copies and repeats count only once.",
  events: "A song cannot hold more than {limit} controller events. Ghost copies and repeats count only once.",
  tracks: "A song cannot hold more than {limit} tracks. Please delete a track first.",
  sections: "A song cannot hold more than {limit} sections. Please delete some sections first.",
  clips: "A song cannot hold more than {limit} audio clips. Please delete some clips first.",
  points: "A song cannot hold more than {limit} chords, tempo changes or time signature changes.",
  loose: "Lyrics, effects and automation together are too large for a song (at most {limit} bytes).",
  ticks: "A song cannot be that long.",
}

export class EditError extends Error {
  readonly code: EditLimit
  readonly limit: number
  constructor(code: EditLimit, limit: number) {
    super(de[code].replace("{limit}", limit.toLocaleString("de")))
    this.name = "EditError"
    this.code = code
    this.limit = limit
  }
}

export const editErrorText = (e: EditError, language: string): string =>
  (language.startsWith("de") ? de : en)[e.code].replace("{limit}", e.limit.toLocaleString(language))
