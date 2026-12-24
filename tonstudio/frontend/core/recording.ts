// Aufnahmen vom Mikrofon: woran man sie erkennt und wie groß sie werden dürfen. Gegenstück auf dem Server: storage.is_recording
// und recording_parts.py. Tests vergleichen beide Seiten.

/** Längste Aufnahme in Sekunden (5:20) und größte in Byte Rohdaten (24 Bit). Beides gilt, damit sich jede fertige Datei abspielen lässt. */
export const MAX_RECORDING_S = 320
export const MAX_RECORDING_BYTES = 48_000_000

/**
 * Stammt die Datei vom Mikrofon? Das sagt allein ihr Ordner. Solche Dateien gehen nie an ein Musikmodell. Umwege wie
 * `clips/../recordings/` zählen mit.
 */
export function isRecording(source_rel: string): boolean {
  const parts: string[] = []
  for (const part of source_rel.toLowerCase().split("/")) {
    if (part === "..") parts.pop()
    else if (part !== "" && part !== ".") parts.push(part)
  }
  return parts.length > 2 && parts[0] === "tonstudio" && parts[1] === "recordings"
}
