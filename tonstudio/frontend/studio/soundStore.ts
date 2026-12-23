// Klangbänke des Projekts und ihre Klänge für die Auswahl. Die Klangdaten selbst lädt erst der Klangmotor.
import { create } from "zustand"
import { tonstudioApi } from "../api"
import type { SoundPreset, Soundfont } from "../types"
import { useStudio } from "./store"

export const BUILTIN = "builtin"
/** Grenze aus backend/soundfonts.py. Darüber bricht schon der Webserver ab, ohne verständliche Meldung. */
export const MAX_BANK_MB = 60

interface SoundState {
  projectId: string
  /** Eigene Klangbänke, `null` solange unbekannt */
  banks: Soundfont[] | null
  presets: Record<string, SoundPreset[]>
  busy: "upload" | "delete" | null
  /** Holt die Liste des Projekts neu */
  load(projectId: string): Promise<void>
  /** Holt die Klänge einer Klangbank, falls sie noch fehlen */
  need(id: string): Promise<void>
  upload(file: File): Promise<Soundfont>
  /** `false`: Der offene Song ist noch nicht gespeichert, der Server könnte die Benutzung nicht prüfen. */
  remove(id: string): Promise<boolean>
}

const pending = new Map<string, Promise<void>>()

export const useSounds = create<SoundState>()((set, get) => ({
  projectId: "",
  banks: null,
  presets: {},
  busy: null,

  async load(projectId) {
    if (projectId !== get().projectId) {
      const own = get().presets[BUILTIN]
      set({ projectId, banks: null, presets: own ? { [BUILTIN]: own } : {} })
    }
    if (!projectId) return
    const banks = await tonstudioApi.soundfonts(projectId)
    if (projectId === get().projectId) set({ banks })
  },

  need(id) {
    const { projectId, presets } = get()
    if (presets[id]) return Promise.resolve()
    const slot = `${projectId}/${id}`
    let run = pending.get(slot)
    if (!run) {
      run = tonstudioApi.presets(projectId, id).then((found) => {
        if (projectId === get().projectId) set({ presets: { ...get().presets, [id]: found } })
      }).finally(() => pending.delete(slot))
      pending.set(slot, run)
    }
    return run
  },

  async upload(file) {
    const { projectId } = get()
    set({ busy: "upload" })
    try {
      const bank = await tonstudioApi.uploadSoundfont(projectId, file)
      if (projectId === get().projectId) set({ banks: [bank, ...(get().banks ?? [])] })
      return bank
    } finally {
      set({ busy: null })
    }
  },

  async remove(id) {
    const { projectId } = get()
    set({ busy: "delete" })
    try {
      if (!(await useStudio.getState().flush())) return false
      await tonstudioApi.deleteSoundfont(projectId, id)
      if (projectId === get().projectId) set({ banks: (get().banks ?? []).filter((b) => b.id !== id) })
      return true
    } finally {
      set({ busy: null })
    }
  },
}))

/** Die Spur benutzt eine Klangbank, die es im Projekt nicht (mehr) gibt. */
export const isMissing = (banks: Soundfont[] | null, soundfont: string) =>
  soundfont !== BUILTIN && banks !== null && !banks.some((b) => b.id === soundfont)
