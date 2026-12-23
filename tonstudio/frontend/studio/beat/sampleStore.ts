// Bibliothek des Projekts für die Samples im Beatcomputer: Liste, Hochladen und die Meldung, wenn es schiefgeht.
import { create } from "zustand"
import { tonstudioApi } from "../../api"
import { MAX_SAMPLE_BYTES } from "../../engine/samples"
import type { LibraryItem } from "../../types"
import { useStudio } from "../store"
import { putSample } from "./sampleActions"

/** Größere spielt der Klangmotor nicht, und ab 64 MB bricht der Webserver ohne verständliche Meldung ab. */
export const MAX_SAMPLE_MB = MAX_SAMPLE_BYTES / 1024 / 1024

export interface UploadFailure {
  /** Name der Datei */
  name: string
  /** `null`: zu groß */
  error: unknown
}
interface SampleState {
  projectId: string
  /** `null`, solange unbekannt */
  items: LibraryItem[] | null
  /** Die Liste ließ sich nicht laden. */
  error: unknown
  busy: boolean
  failed: UploadFailure | null
  /** Holt die Liste neu. Fehler stehen in `error`. */
  load(projectId: string): Promise<void>
  /** Lädt eine Datei hoch und legt sie auf die Zeile, die beim Start gewählt war. */
  upload(file: File, trackId: string, pitch: number): Promise<void>
}

export const useSamples = create<SampleState>()((set, get) => ({
  projectId: "",
  items: null,
  error: null,
  busy: false,
  failed: null,

  async load(projectId) {
    if (projectId !== get().projectId) set({ projectId, items: null, failed: null })
    set({ error: null })
    if (!projectId) return
    const before = get().items
    try {
      const fresh = await tonstudioApi.library(projectId)
      if (projectId !== get().projectId) return
      // Was währenddessen hochgeladen wurde, kennt die Antwort vielleicht noch nicht.
      const late = (before && get().items?.filter((i) => !before.includes(i) && !findSample(fresh, i.source_rel))) ?? []
      set({ items: [...late, ...fresh] })
    } catch (error) {
      if (projectId === get().projectId) set({ error })
    }
  },

  async upload(file, trackId, pitch) {
    const { projectId, song } = useStudio.getState()
    if (!song || get().busy) return
    if (file.size > MAX_SAMPLE_MB * 1024 * 1024) return set({ failed: { name: file.name, error: null } })
    set({ busy: true, failed: null })
    try {
      // Die Antwort nennt die Gruppe nicht, Hochgeladenes liegt aber immer bei den eigenen Clips.
      const item: LibraryItem = { ...(await tonstudioApi.upload(projectId, file)), group: "tonstudio" }
      if (projectId === get().projectId) {
        const { items } = get()
        if (items) set({ items: [item, ...items] })
        else await get().load(projectId)
      }
      // Inzwischen ein anderer Song: Die Datei liegt in der Bibliothek, dieselbe Spur-ID meint aber eine andere Spur.
      const now = useStudio.getState()
      if (now.projectId === projectId && now.song?.id === song.id) putSample(trackId, pitch, item.source_rel)
    } catch (error) {
      const tooBig = (error as { status?: number }).status === 413
      set({ failed: { name: file.name, error: tooBig ? null : error } })
    } finally {
      set({ busy: false })
    }
  },
}))

/** Eintrag zu einer Datei. Gleiche Dateien stehen nur einmal in der Liste, die anderen Fundorte in `copies`. */
export const findSample = (items: readonly LibraryItem[] | null, rel: string): LibraryItem | undefined =>
  items?.find((i) => i.source_rel === rel || i.copies?.includes(rel))
