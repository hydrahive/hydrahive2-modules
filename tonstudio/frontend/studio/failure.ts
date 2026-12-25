import { EditError, editErrorText } from "../edit/errors"
import { EngineError, engineErrorText } from "../engine/errors"
import { midiErrorText } from "../midi/errors"
import { MusicXmlError, musicXmlErrorText } from "../musicxml/errors"

/** Fehler als Satz für den Nutzer. `offline`: Text für eine fehlgeschlagene Verbindung (der Browser meldet nur „Failed to fetch“). */
export function failureText(e: unknown, language: string, offline: string): string {
  if (e instanceof TypeError) return offline
  if (e instanceof EditError) return editErrorText(e, language)
  if (e instanceof MusicXmlError) return musicXmlErrorText(e, language)
  return e instanceof EngineError ? engineErrorText(e, language) : midiErrorText(e, language)
}
