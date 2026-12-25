// Einfache Ansicht: Songs anlegen und Stile tauschen. Der Song selbst liegt wie immer in `useStudio`.
import { create } from "zustand"
import { tonstudioApi } from "../api"
import { recall, remember } from "../studio/memory"
import { play, seek, stop, usePlayer } from "../studio/player"
import { useStudio } from "../studio/store"
import { loadTemplate, TEMPLATES } from "../templates"
import type { Song, SongDraft } from "../types"
import { padSong, type PadNames } from "./padSong"
import { styleSong } from "./styleSong"

export const STYLES = TEMPLATES.map((x) => x.id)
export type Style = (typeof TEMPLATES)[number]["id"]

interface EasyState {
  busy: boolean
  /** `blocked`: Der offene Song ist noch nicht gespeichert. */
  error: { blocked: true } | { cause: unknown } | null
  /** Song gleich nach der Wahl des Stils. Ist er noch derselbe, geht beim Tauschen nichts verloren. */
  untouched: Pick<Song, "id" | "tracks" | "patterns" | "sections"> | null
}
export const useEasy = create<EasyState>()(() => ({ busy: false, error: null, untouched: null }))
const set = useEasy.setState

async function run(job: () => Promise<boolean>): Promise<boolean> {
  if (useEasy.getState().busy) return false
  set({ busy: true, error: null })
  try {
    if (await job()) return true
    set({ error: { blocked: true } })
  } catch (cause) {
    set({ error: { cause } })
  } finally {
    set({ busy: false })
  }
  return false
}

export const closeSong = (): Promise<boolean> => run(() => useStudio.getState().close())
export const openSong = (projectId: string, id: string): Promise<boolean> => run(() => useStudio.getState().open(projectId, id))

/** Legt den Song an und öffnet ihn. Vorher wird gesichert, was offen ist: Sonst entstünde einer, den man danach nicht sieht. */
const add = async (projectId: string, draft: SongDraft): Promise<boolean> =>
  await useStudio.getState().flush() && useStudio.getState().adopt(projectId, await tonstudioApi.importSong(projectId, draft))

export const isUntouched = (song: Song): boolean => {
  const { untouched } = useEasy.getState()
  return untouched?.id === song.id && untouched.tracks === song.tracks && untouched.patterns === song.patterns && untouched.sections === song.sections
}
export const styleOf = (songId: string): Style | undefined => STYLES.find((x) => x === recall(`style-${songId}`))

/** Wählt den Stil und spielt gleich den Refrain. Ein offener Song bekommt den neuen Inhalt als einen Schritt, der sich zurücknehmen lässt. */
export async function chooseStyle(projectId: string, style: Style, titleOf: (style: Style) => string, named: (name: string) => string): Promise<void> {
  const done = await run(async () => {
    const draft = styleSong(await loadTemplate(style), titleOf(style), named)
    const { song } = useStudio.getState()
    if (!song) return add(projectId, draft)
    const old = styleOf(song.id), title = old && song.title === titleOf(old) ? draft.title : song.title
    const { id, format, format_version, version, created_at, updated_at } = song
    useStudio.getState().change("easy_style", () => ({ id, format, format_version, version, created_at, updated_at, ...draft, title }))
    return true
  })
  const { song } = useStudio.getState()
  if (!done || !song) return
  remember(`style-${song.id}`, style)
  set({ untouched: song })
  seek(song.sections.find((s) => s.kind === "chorus")?.tick_start ?? 0)
  if (usePlayer.getState().state === "stopped") void play()
}

/** Öffnet den Song zum Losspielen. Je Projekt gibt es einen, er wird beim ersten Mal angelegt. */
export async function openPads(projectId: string, known: readonly string[], names: PadNames): Promise<boolean> {
  const last = recall(`pads-${projectId}`)
  if (known.includes(last)) return openSong(projectId, last)
  const done = await run(() => add(projectId, padSong(names)))
  const { song } = useStudio.getState()
  if (done && song) remember(`pads-${projectId}`, song.id)
  return done
}
export const isPadSong = (projectId: string, songId: string): boolean => recall(`pads-${projectId}`) === songId

export const isActive = ({ state, loading }: { state: string; loading: boolean }): boolean => state !== "stopped" || loading
/** Stopp führt immer an den Anfang zurück, „Anhören“ beginnt immer vorn. */
export function toggleSong(): void {
  if (isActive(usePlayer.getState())) return stopSong()
  seek(0)
  void play()
}
export function stopSong(): void {
  stop()
  seek(0)
}
