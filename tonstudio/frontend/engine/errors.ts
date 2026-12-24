// Fehler des Klangmotors mit festem Code. Die Texte liegen hier statt in ../errors.ts, damit sie erst mit dem Motor
// geladen werden.

const de = {
  insecure_context: "Das Tonstudio kann hier keinen Klang erzeugen: Der Browser erlaubt das nur über HTTPS. Bitte die Seite mit https:// öffnen.",
  no_audio_worklet: "Dieser Browser kann keinen Klang im Tonstudio erzeugen (AudioWorklet fehlt). Bitte einen aktuellen Browser benutzen.",
  audio_blocked: "Der Browser hat den Ton noch gesperrt. Bitte einmal auf die Seite klicken und erneut starten.",
  library_unavailable: "Der Klangmotor konnte nicht geladen werden. Bitte die Seite neu laden.",
  soundfont_unavailable: "Die Klänge konnten nicht geladen werden. Bitte Verbindung prüfen und erneut versuchen.",
  too_many_tracks: "Mehr als 64 Spuren kann der Klangmotor nicht gleichzeitig spielen.",
  too_many_events: "Der Song ergibt zu viele Noten zum Abspielen. Bitte sehr lange Wiederholungen kurzer Patterns kürzen.",
  sample_unavailable: "Ein eigenes Sample oder eine Audiodatei fehlt oder lässt sich nicht lesen. Bei Samples klingt dafür das Instrument, Audiospuren bleiben still.",
  sample_too_large: "Ein eigenes Sample oder eine Audiodatei ist zu groß. Erlaubt sind 50 MB und 5:30 Minuten je Datei, alle zusammen je nach Gerät 256 MB bis 1 GB im Speicher. Bei Samples klingt dafür das Instrument, Audiospuren bleiben still.",
  stretch_unavailable: "Das Tempo eines Audio-Clips lässt sich nicht anpassen. Dieser Clip bleibt still.",
}
export type EngineErrorCode = keyof typeof de

const en: Record<EngineErrorCode, string> = {
  insecure_context: "The sound studio cannot play sound here: the browser only allows it over HTTPS. Please open the page with https://.",
  no_audio_worklet: "This browser cannot play sound in the sound studio (AudioWorklet is missing). Please use a current browser.",
  audio_blocked: "The browser is still blocking sound. Please click on the page once and start again.",
  library_unavailable: "The sound engine could not be loaded. Please reload the page.",
  soundfont_unavailable: "The sounds could not be loaded. Please check the connection and try again.",
  too_many_tracks: "The sound engine cannot play more than 64 tracks at once.",
  too_many_events: "The song results in too many notes to play. Please shorten very long repeats of short patterns.",
  sample_unavailable: "A sample or audio file is missing or cannot be read. For samples the instrument plays instead, audio tracks stay silent.",
  sample_too_large: "A sample or audio file is too large. The limits are 50 MB and 5:30 minutes per file, and 256 MB to 1 GB in memory for all of them, depending on the device. For samples the instrument plays instead, audio tracks stay silent.",
  stretch_unavailable: "The tempo of an audio clip cannot be adjusted. This clip stays silent.",
}

export class EngineError extends Error {
  readonly code: EngineErrorCode
  constructor(code: EngineErrorCode, cause?: unknown) {
    super(de[code], { cause })
    this.name = "EngineError"
    this.code = code
  }
}

export function engineErrorText(e: unknown, language: string): string {
  if (e instanceof EngineError) return (language.startsWith("de") ? de : en)[e.code]
  return e instanceof Error ? e.message : String(e)
}
