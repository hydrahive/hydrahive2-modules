import { EngineError, engineErrorText } from "../engine/errors"
import { midiErrorText } from "../midi/errors"

/** Fehler als Satz für den Nutzer. `offline`: Text für eine fehlgeschlagene Verbindung (der Browser meldet nur „Failed to fetch“). */
export function failureText(e: unknown, language: string, offline: string): string {
  if (e instanceof TypeError) return offline
  return e instanceof EngineError ? engineErrorText(e, language) : midiErrorText(e, language)
}
