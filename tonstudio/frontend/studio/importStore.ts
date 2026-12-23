// MIDI-Datei öffnen: Fortschritt, Bericht und Fehler. Liegt außerhalb der Ansicht, damit ein laufender Import und sein
// Bericht den Wechsel zur Bibliothek überstehen.
import { create } from "zustand"
import type { ImportStep } from "../midi/importMidi"
import type { ImportReport } from "../midi/report"
import { useStudio } from "./store"

interface ImportState {
  fileName: string
  /** `null`: gerade läuft kein Import */
  step: ImportStep | null
  report: ImportReport | null
  /** Warum es nicht ging. `blocked`: Der offene Song ist noch nicht gespeichert, `not_shown`: angelegt, aber nicht geöffnet. */
  failure: { kind: "blocked" | "not_shown" } | { kind: "error"; error: unknown } | null
  /** `true`, wenn ein Song entstanden ist */
  run(projectId: string, file: File): Promise<boolean>
  dismiss(): void
}

export const useImport = create<ImportState>()((set, get) => ({
  fileName: "",
  step: null,
  report: null,
  failure: null,

  async run(projectId, file) {
    if (get().step) return false
    set({ fileName: file.name, step: "read", report: null, failure: null })
    try {
      // Vorher prüfen: Sonst entstünde ein Song, den man danach nicht zu sehen bekommt.
      if (!(await useStudio.getState().flush())) {
        set({ failure: { kind: "blocked" } })
        return false
      }
      // Erst hier laden, die Bibliotheks-Ansicht braucht den Import nicht
      const { importMidi } = await import("../midi/importMidi")
      const { song, report } = await importMidi(projectId, file, (step) => set({ step }))
      if (await useStudio.getState().adopt(projectId, song)) set({ report })
      else set({ failure: { kind: "not_shown" } })
      return true
    } catch (error) {
      set({ failure: { kind: "error", error } })
      return false
    } finally {
      set({ step: null })
    }
  },

  dismiss: () => set({ report: null, failure: null }),
}))
