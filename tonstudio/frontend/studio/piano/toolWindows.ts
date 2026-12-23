// Welches Fenster der Werkzeugzeile offen ist. Immer nur eins, sie lägen sonst übereinander.
import { create } from "zustand"

export type ToolWindowName = "quantize" | "harmony" | "arpeggio" | "step" | "slots" | "sample"
export const useToolWindow = create<{ open: ToolWindowName | null }>()(() => ({ open: null }))
export const openWindow = (open: ToolWindowName | null): void => useToolWindow.setState({ open })
