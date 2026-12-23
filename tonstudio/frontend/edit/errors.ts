// Grenzen des Song-Formats, geprüft vor der Änderung: Der Song bleibt dann, wie er war.
const de = {
  parts: "Mehr als {limit} Blöcke passen nicht in einen Song. Bitte vorher Blöcke löschen oder zusammenkleben.",
  patterns: "Mehr als {limit} Patterns passen nicht in einen Song. Geister-Kopien brauchen kein eigenes Pattern.",
  notes: "Mehr als {limit} Noten passen nicht in einen Song. Geister-Kopien und Wiederholungen zählen nur einmal.",
  events: "Mehr als {limit} Regler-Ereignisse passen nicht in einen Song. Geister-Kopien und Wiederholungen zählen nur einmal.",
}
export type EditLimit = keyof typeof de

const en: Record<EditLimit, string> = {
  parts: "A song cannot hold more than {limit} blocks. Please delete or glue some blocks first.",
  patterns: "A song cannot hold more than {limit} patterns. Ghost copies do not need a pattern of their own.",
  notes: "A song cannot hold more than {limit} notes. Ghost copies and repeats count only once.",
  events: "A song cannot hold more than {limit} controller events. Ghost copies and repeats count only once.",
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
