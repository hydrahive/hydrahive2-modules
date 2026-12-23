// 16 Pads zum Anspielen: Tonhöhen, Tasten und Anschlag. Reine Funktionen.
export const PAD_COUNT = 16
export const COLUMNS = 4
const TOP = 128 - PAD_COUNT

/** Stellen auf der Tastatur, von unten links nach oben rechts wie die Pads. Sie gelten unabhängig von der Beschriftung. */
export const PAD_CODES = [
  "KeyZ", "KeyX", "KeyC", "KeyV", "KeyA", "KeyS", "KeyD", "KeyF", "KeyQ", "KeyW", "KeyE", "KeyR", "Digit1", "Digit2", "Digit3", "Digit4",
] as const
export type PadCode = (typeof PAD_CODES)[number]

/** Tiefste Tonhöhe am Anfang: Bassdrum, sonst das C unter dem eingestrichenen */
export const firstPitch = (drums: boolean): number => (drums ? 36 : 48)
/** Nächste oder vorige 16 Klänge, bei anderen Instrumenten eine Oktave */
export const movePads = (first: number, drums: boolean, by: 1 | -1): number => Math.min(TOP, Math.max(0, first + by * (drums ? PAD_COUNT : 12)))

/** Nummern der Pads in Lesereihenfolge: Das erste liegt unten links, wie bei Drum-Maschinen. */
export const PAD_ORDER: readonly number[] = Array.from({ length: PAD_COUNT }, (_, i) => (COLUMNS - 1 - Math.floor(i / COLUMNS)) * COLUMNS + (i % COLUMNS))

const SOFT = 40
/** Anschlag nach der Höhe im Pad: unten leise, oben laut. `share` 0 unten bis 1 oben */
export const touchVelocity = (share: number): number => Math.round(SOFT + (127 - SOFT) * Math.min(1, Math.max(0, share)))

/** Beschriftung ohne Auskunft des Browsers: Auf deutschen Tastaturen liegt dort das Y. */
export const codeLabel = (code: PadCode, german: boolean): string => (code === "KeyZ" && german ? "Y" : code.slice(-1))
