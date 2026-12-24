// Grenzen des Song-Formats und Fehler in einer Pattern-Folge, geprüft vor der Änderung: Der Song bleibt dann, wie er war.
const de = {
  slot_unknown: "Den Platz „{limit}“ gibt es nicht. Eine Folge besteht aus den Buchstaben A bis H, zum Beispiel AABA.",
  slot_empty: "Auf Platz {limit} liegt noch kein Pattern.",
  parts: "Mehr als {limit} Blöcke passen nicht in einen Song. Bitte vorher Blöcke löschen oder zusammenkleben.",
  patterns: "Mehr als {limit} Patterns passen nicht in einen Song. Geister-Kopien brauchen kein eigenes Pattern.",
  notes: "Mehr als {limit} Noten passen nicht in einen Song. Geister-Kopien und Wiederholungen zählen nur einmal.",
  events: "Mehr als {limit} Regler-Ereignisse passen nicht in einen Song. Geister-Kopien und Wiederholungen zählen nur einmal.",
  tracks: "Mehr als {limit} Spuren passen nicht in einen Song. Bitte vorher eine Spur löschen.",
  sections: "Mehr als {limit} Abschnitte passen nicht in einen Song. Bitte vorher Abschnitte löschen.",
  clips: "Mehr als {limit} Audio-Clips passen nicht in einen Song. Bitte vorher Clips löschen.",
  points: "Mehr als {limit} Akkorde, Tempo- oder Taktwechsel passen nicht in einen Song.",
  loose: "Liedtext und Effekte sind zusammen zu groß für einen Song (höchstens {limit} Byte).",
  curve: "Mehr als {limit} Punkte passen nicht in eine Automations-Kurve.",
  automation: "Mehr als {limit} Automations-Punkte passen nicht in einen Song. Bitte vorher Kurven löschen.",
  mixes: "Mehr als {limit} Mix-Stände passen nicht in einen Song. Bitte vorher einen Stand löschen oder überschreiben.",
  mix_points: "Mehr als {limit} Automations-Punkte passen nicht in alle Mix-Stände zusammen. Bitte vorher einen Stand löschen.",
  ticks: "So lang darf ein Song nicht werden.",
}
export type EditCode = keyof typeof de
/** Alles, was eine Zahl als Grenze hat */
export type EditLimit = Exclude<EditCode, "slot_unknown" | "slot_empty">

const en: Record<EditCode, string> = {
  slot_unknown: "There is no slot “{limit}”. A chain consists of the letters A to H, for example AABA.",
  slot_empty: "There is no pattern in slot {limit} yet.",
  parts: "A song cannot hold more than {limit} blocks. Please delete or glue some blocks first.",
  patterns: "A song cannot hold more than {limit} patterns. Ghost copies do not need a pattern of their own.",
  notes: "A song cannot hold more than {limit} notes. Ghost copies and repeats count only once.",
  events: "A song cannot hold more than {limit} controller events. Ghost copies and repeats count only once.",
  tracks: "A song cannot hold more than {limit} tracks. Please delete a track first.",
  sections: "A song cannot hold more than {limit} sections. Please delete some sections first.",
  clips: "A song cannot hold more than {limit} audio clips. Please delete some clips first.",
  points: "A song cannot hold more than {limit} chords, tempo changes or time signature changes.",
  loose: "Lyrics and effects together are too large for a song (at most {limit} bytes).",
  curve: "An automation curve cannot hold more than {limit} points.",
  automation: "A song cannot hold more than {limit} automation points. Please delete some curves first.",
  mixes: "A song cannot hold more than {limit} mixes. Please delete or overwrite a mix first.",
  mix_points: "All mixes together cannot hold more than {limit} automation points. Please delete a mix first.",
  ticks: "A song cannot be that long.",
}

/** Das Zeichen kann aus einer Eingabe stammen, deshalb eine Funktion: „$&“ hätte als Ersatztext eine Bedeutung. */
const fillIn = (text: string, limit: number | string, language: string) =>
  text.replace("{limit}", () => (typeof limit === "number" ? limit.toLocaleString(language) : limit))

export class EditError extends Error {
  readonly code: EditCode
  /** Die Grenze, bei einer Pattern-Folge das Zeichen, um das es geht */
  readonly limit: number | string
  constructor(code: EditCode, limit: number | string) {
    super(fillIn(de[code], limit, "de"))
    this.name = "EditError"
    this.code = code
    this.limit = limit
  }
}

export const editErrorText = (e: EditError, language: string): string =>
  fillIn((language.startsWith("de") ? de : en)[e.code], e.limit, language)
