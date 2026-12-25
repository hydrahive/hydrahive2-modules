// Was für eine Datei das ist, zeigt der Inhalt. Erst wenn der nichts verrät, zählt die Endung. Reine Funktion.

/** `head`: die ersten Bytes. Im Zweifel MIDI, dessen Fehlertext nennt dann die erlaubten Dateien. */
export function fileKind(head: Uint8Array, name: string): "midi" | "musicxml" {
  const starts = (...bytes: number[]) => bytes.every((b, i) => head[i] === b)
  if (starts(0x4d, 0x54, 0x68, 0x64)) return "midi"                      // MThd
  if (starts(0x50, 0x4b) || starts(0xff, 0xfe) || starts(0xfe, 0xff)) return "musicxml"          // ZIP, UTF-16
  const from = starts(0xef, 0xbb, 0xbf) ? 3 : 0, first = head.subarray(from).find((b) => b > 32)
  return first === 0x3c || /\.(?:musicxml|mxl|xml)$/i.test(name) ? "musicxml" : "midi"
}
