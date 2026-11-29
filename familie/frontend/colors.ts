/** Farbnamen der Palette für Screenreader (ein Knopf „#f87171“ sagt nichts). */
export const COLOR_KEYS: Record<string, string> = {
  "#69d7ff": "sky", "#4ade80": "green", "#facc15": "yellow", "#fb923c": "orange", "#f87171": "red",
  "#f472b6": "pink", "#2dd4bf": "teal", "#a3e635": "lime", "#94a3b8": "gray",
}

type Translate = (key: string) => string

/** Name der Farbe (z. B. „Rot“); Farben außerhalb der Palette bleiben beim Hex-Wert. */
export function colorLabel(hex: string, t: Translate): string {
  const key = COLOR_KEYS[hex.toLowerCase()]
  return key ? t(`colorName.${key}`) : hex
}
