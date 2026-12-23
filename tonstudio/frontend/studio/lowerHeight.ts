// Höhe des unteren Felds: gemerkt je Browser, begrenzt durch das Fenster. Reine Funktionen.
export const LOWER_MIN = 120
export const LOWER_DEFAULT = 320

/** Mehr als 60 % des Fensters nimmt das Feld nie, sonst bliebe von der Zeitachse nichts. */
export const lowerMax = (windowHeight: number): number => Math.max(LOWER_MIN, Math.round(windowHeight * 0.6))
export const fitLower = (height: number, windowHeight: number): number => Math.round(Math.min(lowerMax(windowHeight), Math.max(LOWER_MIN, height)))

/** Gespeicherter Text. Fehlt er oder ist er unbrauchbar, gilt die Standardhöhe. */
export const parseLower = (text: string): number => (/^\d{1,5}$/.test(text) ? Number(text) : LOWER_DEFAULT)
