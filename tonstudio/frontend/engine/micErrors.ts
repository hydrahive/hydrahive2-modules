// Fehler der Mikrofon-Aufnahme mit festem Code. Die Texte liegen hier wie in errors.ts, damit sie erst mit der Aufnahme laden.

const de = {
  insecure_context: "Aufnehmen geht nur über HTTPS. Bitte die Seite mit https:// öffnen.",
  unsupported: "Dieser Browser kann nicht vom Mikrofon aufnehmen. Bitte einen aktuellen Browser benutzen.",
  needs_click: "Das Mikrofon geht nur nach einem Klick an. Bitte noch einmal klicken.",
  not_allowed: "Der Zugriff auf das Mikrofon ist nicht erlaubt. Bitte im Browser neben der Adresse freigeben, sonst in den Einstellungen des Geräts.",
  no_device: "Dieses Mikrofon ist nicht da. Bitte anschließen oder ein anderes wählen.",
  busy: "Das Mikrofon lässt sich nicht öffnen. Meist benutzt es gerade ein anderes Programm.",
  unplugged: "Das Mikrofon ist weg: abgezogen, oder der Zugriff wurde entzogen. Was bis dahin aufgenommen wurde, ist noch da.",
  tape_full: "Die Aufnahme ist zu Ende, weil der Speicher dafür voll ist. Was bis dahin aufgenommen wurde, ist vollständig da.",
  audio_closed: "Die Aufnahme ist zu Ende, weil die Wiedergabe geschlossen wurde. Was bis dahin aufgenommen wurde, ist noch da.",
  aborted: "Das Öffnen des Mikrofons wurde abgebrochen.",
}
export type MicErrorCode = keyof typeof de

const en: Record<MicErrorCode, string> = {
  insecure_context: "Recording only works over HTTPS. Please open the page with https://.",
  unsupported: "This browser cannot record from a microphone. Please use a current browser.",
  needs_click: "The microphone only turns on after a click. Please click again.",
  not_allowed: "Access to the microphone is not allowed. Please allow it next to the address in the browser, or in the settings of the device.",
  no_device: "This microphone is not there. Please connect it or choose another one.",
  busy: "The microphone cannot be opened. Usually another program is using it.",
  unplugged: "The microphone is gone: it was unplugged, or access was withdrawn. What was recorded up to then is still there.",
  tape_full: "The recording has ended because its memory is full. Everything recorded up to then is there.",
  audio_closed: "The recording has ended because playback was closed. What was recorded up to then is still there.",
  aborted: "Opening the microphone was cancelled.",
}

export class MicError extends Error {
  readonly code: MicErrorCode
  constructor(code: MicErrorCode, cause?: unknown) {
    super(de[code], { cause })
    this.name = "MicError"
    this.code = code
  }
}

export function micErrorText(e: unknown, language: string): string {
  if (e instanceof MicError) return (language.startsWith("de") ? de : en)[e.code]
  return e instanceof Error ? e.message : String(e)
}

/** Fehler von `getUserMedia` → eigener Code */
export function micErrorOf(e: unknown): MicError {
  if (e instanceof MicError) return e
  switch ((e as { name?: string } | null)?.name) {
    case "NotAllowedError": case "SecurityError": return new MicError("not_allowed", e)
    case "NotFoundError": case "OverconstrainedError": return new MicError("no_device", e)
    case "NotReadableError": case "AbortError": return new MicError("busy", e)
    default: return new MicError("unsupported", e)
  }
}
