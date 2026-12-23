// Welches Fenster einer Werkzeugzeile offen ist. Immer nur eins, sie lägen sonst übereinander.
import { create } from "zustand"

export type ToolWindowName = "quantize" | "harmony" | "arpeggio" | "step" | "slots" | "pads" | "sample" | "record" | "midi"
export const useToolWindow = create<{ open: ToolWindowName | null }>()(() => ({ open: null }))
export const openWindow = (open: ToolWindowName | null): void => useToolWindow.setState({ open })
/** Der Editor geht zu. Die Fenster der Transportleiste gehören ihm nicht. */
export function closeEditorWindow(): void {
  const { open } = useToolWindow.getState()
  if (open !== "record" && open !== "midi") openWindow(null)
}
