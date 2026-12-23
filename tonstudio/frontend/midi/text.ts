// Texte aus MIDI-Dateien sind Fremdtext in unbekanntem Zeichensatz: UTF-8, sonst Latin-1 (Windows-1252).
import { change, type ImportReport } from "./report"

// Steuerzeichen (außer Zeilenumbruch) und Zeichen, die die Schreibrichtung umdrehen
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g

/** Auch für Namen von MIDI-Geräten */
export const noControls = (s: string): string => s.replace(CONTROL, "")

export function decodeText(data: Uint8Array): string {
  let s: string
  try {
    s = new TextDecoder("utf-8", { fatal: true }).decode(data)
  } catch {
    s = new TextDecoder("windows-1252").decode(data)
  }
  return noControls(s.replace(/\r\n?/g, "\n"))
}

/** Auf `max` Zeichen kürzen, ohne Emojis zu zerteilen (der Server zählt genauso). */
export function shorten(s: string, max: number, report: ImportReport): string {
  if (s.length <= max) return s
  const chars = [...s]
  if (chars.length <= max) return s
  change(report, "shortened")
  return chars.slice(0, max).join("")
}

export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim()
