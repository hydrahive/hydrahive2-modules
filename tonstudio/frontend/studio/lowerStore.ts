// Unteres Feld: offen oder zu und welcher Reiter. Liegt außerhalb der Ansicht, damit auch die Zeitachse einen Editor öffnen kann.
import { create } from "zustand"
import { recall, remember } from "./memory"

export const LOWER_TABS = ["piano", "beat", "launch", "list", "score", "mixer", "automation", "produce"] as const
export type LowerTab = (typeof LOWER_TABS)[number]
/** Editoren für einen Block */
export const EDITORS: readonly LowerTab[] = ["piano", "beat", "list"]
/** Diese lassen sich groß zeigen. */
export const CAN_BE_BIG: readonly LowerTab[] = [...EDITORS, "launch", "score", "mixer", "automation", "produce"]

/**
 * `focus`: Der Editor soll beim nächsten Zeichnen den Fokus nehmen. `big`: Er nimmt den Platz der Zeitachse mit, das merkt
 * sich der Browser nicht, sonst fehlte sie beim nächsten Besuch.
 */
export const useLower = create<{ open: boolean; tab: LowerTab; focus: boolean; big: boolean }>()(() => ({
  open: recall("lower") === "open", tab: LOWER_TABS.find((x) => x === recall("lower-tab")) ?? "piano", focus: false, big: false,
}))

export function showLower(open: boolean): void {
  remember("lower", open ? "open" : "closed")
  useLower.setState(open ? { open } : { open, big: false })
}
export function pickLower(tab: LowerTab): void {
  remember("lower-tab", tab)
  // Die 64 Pads brauchen Platz: Das Launchpad geht gleich groß auf.
  if (tab !== useLower.getState().tab || !useLower.getState().open) useLower.setState((s) => ({ big: tab === "launch" || (s.big && s.tab !== "launch" && CAN_BE_BIG.includes(tab)) }))
  useLower.setState({ tab })
  showLower(true)
}

export const setBig = (big: boolean): void => useLower.setState({ big })

/** Öffnet den Editor mit dem ausgewählten Block. Die Tasten gelten danach dort. */
function openWith(tab: "piano" | "beat"): void {
  pickLower(tab)
  useLower.setState({ focus: true })
}
export const openPiano = (): void => openWith("piano")
export const openBeat = (): void => openWith("beat")
/** Nur einmal je Öffnen: Wer später durch die Reiter wandert, behält dort seinen Fokus. */
export function takeFocus(): boolean {
  const { focus } = useLower.getState()
  if (focus) useLower.setState({ focus: false })
  return focus
}
