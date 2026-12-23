// Gelernte Regler bewegen Lautstärke und Panorama der Spur. Eine Drehung ist ein Schritt im Verlauf, wie am Regler der Seite.
import { editSong } from "../blockActions"
import { grab } from "../history"
import { useStudio } from "../store"
import { GAIN_MIN, setGain, setPan } from "../trackEdits"

export type TrackKnob = "gain" | "pan"

/** Kurve der Kanallautstärke (CC 7) wie im Klangmotor: 100 ist 0 dB, 127 gut +4 dB, 0 ist still. */
export const knobGain = (value: number): number => (value === 0 ? GAIN_MIN : 40 * Math.log10(value / 100))
/** 0 ganz links, 64 Mitte, 127 ganz rechts */
export const knobPan = (value: number): number => (value - 64) / (value < 64 ? 64 : 63)

/** Geräte schicken Hunderte Werte je Sekunde. Der Song ändert sich höchstens einmal je Bild, der letzte Wert zählt. */
const FRAME_MS = 16
const waiting = new Map<string, () => void>()
let timer: ReturnType<typeof setTimeout> | undefined

export function turnKnob(trackId: string, kind: TrackKnob, value: number): void {
  const songId = useStudio.getState().song?.id
  waiting.set(`${kind} ${trackId}`, () => {
    if (useStudio.getState().song?.id !== songId) return          // inzwischen ist ein anderer Song offen
    grab()
    editSong(kind, (s) => (kind === "gain" ? setGain(s, trackId, knobGain(value)) : setPan(s, trackId, knobPan(value))), `${kind} ${trackId}`)
  })
  timer ??= setTimeout(flush, FRAME_MS)
}

function flush(): void {
  timer = undefined
  const all = [...waiting.values()]
  waiting.clear()
  for (const run of all) run()
}
