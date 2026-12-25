// Neuen Song beginnen, aus einer MIDI- oder MusicXML-Datei, einer Vorlage oder leer: Fortschritt, Bericht und Fehler.
// Liegt außerhalb der Ansicht, damit ein laufender Import und sein Bericht den Wechsel zur Bibliothek überstehen.
import { create } from "zustand"
import { tonstudioApi } from "../api"
import type { ImportStep } from "../midi/importMidi"
import type { ImportReport } from "../midi/report"
import type { MusicXmlReport } from "../musicxml/report"
import type { TemplateId } from "../templates"
import { fileKind } from "./fileKind"
import type { Song } from "../types"
import { useStudio } from "./store"

/** Bericht und woher er kommt */
export type OpenedFile = { kind: "midi"; report: ImportReport } | { kind: "musicxml"; report: MusicXmlReport }

/** Vorlage, Beispielsong oder ein Song ohne Spuren */
export type SongStart = TemplateId | "blank"

interface ImportState {
  /** Datei oder Titel, je nachdem, woraus der Song entsteht */
  fileName: string
  /** `null`: gerade läuft kein Import */
  step: ImportStep | null
  opened: OpenedFile | null
  /** Warum es nicht ging. `blocked`: Der offene Song ist noch nicht gespeichert, `not_shown`: angelegt, aber nicht geöffnet. */
  failure: { kind: "blocked" | "not_shown" } | { kind: "error"; error: unknown } | null
  /** `true`, wenn ein Song entstanden ist */
  run(projectId: string, file: File): Promise<boolean>
  /** Wie `run`, für einen neuen Song. Einen Bericht gibt es danach nicht. */
  begin(projectId: string, start: SongStart, title: string): Promise<boolean>
  dismiss(): void
}

async function bringIn(projectId: string, file: File, onStep: (step: ImportStep) => void): Promise<OpenedFile & { song: Song }> {
  const kind = fileKind(new Uint8Array(await file.slice(0, 64).arrayBuffer()), file.name)
  if (kind === "midi") {
    const { importMidi } = await import("../midi/importMidi")
    return { kind, ...await importMidi(projectId, file, onStep) }
  }
  const { importMusicXml } = await import("../musicxml/createSong")
  return { kind, ...await importMusicXml(projectId, file, onStep) }
}

async function newSong(projectId: string, start: SongStart, title: string): Promise<Song> {
  if (start === "blank") return tonstudioApi.createSong(projectId, title)
  const { templateSong } = await import("../templates")
  return tonstudioApi.importSong(projectId, await templateSong(start, title))
}

export const useImport = create<ImportState>()((set, get) => {
  async function add(projectId: string, fileName: string, step: ImportStep, make: () => Promise<{ song: Song; opened: OpenedFile | null }>): Promise<boolean> {
    if (get().step) return false
    set({ fileName, step, opened: null, failure: null })
    try {
      // Vorher prüfen: Sonst entstünde ein Song, den man danach nicht zu sehen bekommt.
      if (!(await useStudio.getState().flush())) {
        set({ failure: { kind: "blocked" } })
        return false
      }
      const { song, opened } = await make()
      if (await useStudio.getState().adopt(projectId, song)) set({ opened })
      else set({ failure: { kind: "not_shown" } })
      return true
    } catch (error) {
      set({ failure: { kind: "error", error } })
      return false
    } finally {
      set({ step: null })
    }
  }
  return {
    fileName: "",
    step: null,
    opened: null,
    failure: null,

    run: (projectId, file) => add(projectId, file.name, "read", async () => {
      // Erst hier laden, die Bibliotheks-Ansicht braucht den Import nicht
      const { song, ...opened } = await bringIn(projectId, file, (step) => set({ step }))
      return { song, opened }
    }),
    begin: (projectId, start, title) => add(projectId, title, "create", async () => ({ song: await newSong(projectId, start, title), opened: null })),

    dismiss: () => set({ opened: null, failure: null }),
  }
})
