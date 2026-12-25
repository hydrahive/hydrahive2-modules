// Liedtexte beim Schreiben, je Song einer. Gespeichert wird beim Verlassen des Felds und vor dem Bestellen, denn jede Änderung
// wird auf dem Server eine Version. Getipptes bleibt hier, bis es gespeichert ist, auch bei Songwechsel, Fehler und Konflikt.
import { create } from "zustand"
import { tonstudioApi } from "../../api"
import { singsLyrics } from "../../core/lyrics"
import type { SyllableLanguage } from "../../core/syllables"
import type { SongLyrics } from "../../types"

export interface LyricsDraft {
  projectId: string
  /** Was im Feld steht */
  text: string
  /** Zuletzt bekannter Stand auf dem Server */
  saved: string
  version: number
  /** `failed`: Es gibt keinen Stand, auf dem sich aufbauen ließe. */
  status: "loading" | "ready" | "failed"
  saving: boolean
  /** Gerade wird ein ganzer Text eingesetzt. So lange ist das Feld gesperrt, sonst ginge Getipptes unter. */
  replacing?: boolean
  error: string | null
  /** Jemand anders hat inzwischen das hier gespeichert. Bis zur Entscheidung speichert nichts von selbst. */
  conflict: SongLyrics | null
}
export const useLyrics = create<{ songs: Readonly<Record<string, LyricsDraft>>; language: SyllableLanguage | null }>()(() => ({ songs: {}, language: null }))
const of = (songId: string): LyricsDraft | undefined => useLyrics.getState().songs[songId]
const patch = (songId: string, change: Partial<LyricsDraft>): void =>
  useLyrics.setState(({ songs }) => (songs[songId] ? { songs: { ...songs, [songId]: { ...songs[songId], ...change } } } : {}))
const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e))
const isDirty = (d: LyricsDraft) => d.status === "ready" && d.text !== d.saved

/** Holt den Text. Ungespeichertes überschreibt er nie. */
export async function loadLyrics(projectId: string, songId: string): Promise<void> {
  const known = of(songId)
  if (known?.status === "loading" || (known && isDirty(known))) return
  if (known?.status !== "ready") useLyrics.setState(({ songs }) => ({ songs: { ...songs, [songId]: { projectId, text: "", saved: "", version: 0, status: "loading", saving: false, error: null, conflict: null } } }))
  try {
    const { version, text } = await tonstudioApi.lyrics(projectId, songId)
    const now = of(songId)
    if (now && !isDirty(now) && !now.saving && version >= now.version) patch(songId, { version, text, saved: text, status: "ready", error: null })
  } catch (e) {
    if (of(songId)?.status === "loading") patch(songId, { status: "failed", error: textOf(e) })
  }
}

export const editLyrics = (songId: string, text: string): void => patch(songId, { text })

const running = new Map<string, Promise<boolean>>()
/** Speichert, wenn sich etwas geändert hat. `false`: Es ist nicht gespeichert, der Grund steht in `error`. */
export function saveLyrics(songId: string): Promise<boolean> {
  const before = running.get(songId)
  if (before) return before.then(() => saveLyrics(songId))
  const draft = of(songId)
  if (!draft || draft.status !== "ready" || draft.conflict) return Promise.resolve(false)
  if (!isDirty(draft)) return Promise.resolve(true)
  const job = send(songId, draft).finally(() => running.delete(songId))
  running.set(songId, job)
  return job
}

async function send(songId: string, { projectId, text, version }: LyricsDraft): Promise<boolean> {
  patch(songId, { saving: true, error: null })
  try {
    const now = await tonstudioApi.saveLyrics(projectId, songId, text, version)
    // Der Server entfernt Steuerzeichen. Wer inzwischen weitergetippt hat, behält sein Feld.
    patch(songId, { version: now.version, saved: now.text, saving: false, ...(of(songId)?.text === text && { text: now.text }) })
    return true
  } catch (e) {
    const conflict = (e as { status?: number }).status === 409 ? await tonstudioApi.lyrics(projectId, songId).catch(() => null) : null
    patch(songId, { saving: false, error: textOf(e), conflict })
    return false
  }
}

/** Konflikt: der eigene Text wird die neueste Version. Der andere bleibt unter den früheren. */
export function keepMine(songId: string): Promise<boolean> {
  const conflict = of(songId)?.conflict
  if (conflict) patch(songId, { version: conflict.version, saved: conflict.text, conflict: null, error: null })
  return saveLyrics(songId)
}
/** Konflikt: der andere Text gilt, der eigene ist weg. */
export function takeOther(songId: string): void {
  const conflict = of(songId)?.conflict
  if (conflict) patch(songId, { version: conflict.version, saved: conflict.text, text: conflict.text, conflict: null, error: null })
}

/** Holt einen früheren Text als neue Version zurück. Was gerade im Feld steht, wird vorher gespeichert. */
export async function restoreLyrics(songId: string, text: string): Promise<boolean> {
  if (!await saveLyrics(songId)) return false
  editLyrics(songId, text)
  return saveLyrics(songId)
}

/**
 * Setzt einen Vorschlag als neue Version ein. Was gerade im Feld steht, wird vorher gespeichert, geht also nicht verloren.
 * `unsaved`: Schon das ging nicht, der Grund steht in `error`. `changed`: Jemand war schneller, hier steht jetzt sein Text. Wirft,
 * wenn der Server nicht antwortet. In allen drei Fällen bleibt der Vorschlag draußen.
 */
export async function replaceLyrics(songId: string, text: string): Promise<"saved" | "changed" | "unsaved"> {
  if (!await saveLyrics(songId)) return "unsaved"
  const draft = of(songId)
  // Inzwischen weitergetippt oder schon das nächste Speichern unterwegs: Das kommt zuerst dran.
  if (!draft || isDirty(draft) || running.has(songId)) return replaceLyrics(songId, text)
  const job = put(songId, draft, text)
  // Wer solange speichern will, wartet darauf.
  running.set(songId, job.catch(() => false).then((said) => said === "saved").finally(() => running.delete(songId)))
  return job
}

async function put(songId: string, { projectId, version }: LyricsDraft, text: string): Promise<"saved" | "changed"> {
  patch(songId, { saving: true, replacing: true, error: null })
  const show = (now: SongLyrics) => patch(songId, { version: now.version, saved: now.text, text: now.text })
  try {
    show(await tonstudioApi.saveLyrics(projectId, songId, text, version))
    return "saved"
  } catch (e) {
    if ((e as { status?: number }).status !== 409) {
      // Vielleicht ging nur die Antwort verloren und der Text steht schon da.
      queueMicrotask(() => void loadLyrics(projectId, songId))
      throw e
    }
    show(await tonstudioApi.lyrics(projectId, songId))
    return "changed"
  } finally {
    patch(songId, { saving: false, replacing: false })
  }
}

/** Vor dem Bestellen: Steht der Text im Auftrag, muss er gespeichert sein. `false`: Das ging nicht. */
export const readyToSing = async (songId: string, prompt: string): Promise<boolean> => {
  const draft = of(songId)
  return !draft || !isDirty(draft) || !singsLyrics(prompt, draft.text) || saveLyrics(songId)
}
/** Version, die dieser Auftrag singt, `null`: keine oder nicht unverändert */
export function sungVersion(songId: string, prompt: string): number | null {
  const draft = of(songId)
  return draft && draft.version > 0 && singsLyrics(prompt, draft.saved) ? draft.version : null
}

/** Gespeicherter Text für das Export-Paket. Geht das Speichern des Getippten nicht, gilt der Stand auf dem Server. */
export async function lyricsToExport(projectId: string, songId: string): Promise<SongLyrics> {
  await saveLyrics(songId)
  return tonstudioApi.lyrics(projectId, songId)
}

if (typeof window !== "undefined") window.addEventListener("beforeunload", (e) => {
  const open = Object.entries(useLyrics.getState().songs).filter(([, d]) => isDirty(d))
  if (open.length === 0) return
  for (const [id] of open) void saveLyrics(id)
  e.preventDefault()
})
