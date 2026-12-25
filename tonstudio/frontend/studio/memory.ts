// Merkt sich je Browser, wo man zuletzt war: Ansicht, Projekt und der offene Song je Projekt.
const PREFIX = "tonstudio-"
type Slot = "project" | "snap" | "strips" | "inspector" | "lower" | "lower-height" | "lower-tab" | "piano-snap" | "piano-scale" | "piano-ghosts"
  | "lane" | "lane-kind" | "lane-shape" | "lane-bend" | "beat-lane" | "beat-lane-kind"
  | "export" | "score" | "score-paper" | "launch-light" | "midi-learn" | "midi-clock" | "record-delay" | "mic" | `midi-in-${string}` | `midi-out-${string}` | `score-key-${string}` | `song-${string}` | `style-${string}` | `pads-${string}` | `folds-${string}`

/** Gesperrter Speicher (privates Fenster) ist kein Fehler, dann merkt sich die Seite eben nichts. */
export function recall(slot: Slot): string {
  try {
    return localStorage.getItem(PREFIX + slot) ?? ""
  } catch {
    return ""
  }
}

export function remember(slot: Slot, value: string): void {
  try {
    localStorage.setItem(PREFIX + slot, value)
  } catch {
    // siehe oben
  }
}
