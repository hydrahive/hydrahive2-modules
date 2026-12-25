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
  untouched: Song | null
}
export const useEasy = create<EasyState>()(() => ({ busy: false, error: null, untouched: null }))
const set = useEasy.setState

let running: Promise<boolean> = Promise.resolve(true)
/** Eins nach dem anderen: Wer mitten im Anlegen etwas anderes öffnet, wartet kurz. */
function run(job: () => Promise<boolean>): Promise<boolean> {
  const before = running
  return running = (async () => {
    await before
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
  })()
}

let visit = 0
/** Die einfache Ansicht geht auf. Was sie zurückgibt, ruft sie beim Schließen auf. */
export function enterEasy(): () => void {
  visit++
  return () => { visit++ }
}
/** Fragt später, ob dieselbe Ansicht noch offen ist. Nach dem Verlassen darf nichts mehr losspielen, dort gibt es keinen Stopp. */
export function stillHere(): () => boolean {
  const mine = visit
  return () => mine === visit
}

export const closeSong = (): Promise<boolean> => run(() => useStudio.getState().close())
export const openSong = (projectId: string, id: string): Promise<boolean> => run(() => useStudio.getState().open(projectId, id))

/** Legt den Song an und öffnet ihn. Vorher wird gesichert, was offen ist: Sonst entstünde einer, den man danach nicht sieht. */
const add = async (projectId: string, draft: SongDraft): Promise<boolean> =>
  await useStudio.getState().flush() && useStudio.getState().adopt(projectId, await tonstudioApi.importSong(projectId, draft))

export const isUntouched = (song: Song): boolean => {
  const { untouched } = useEasy.getState()
  // Den Titel behält `chooseStyle`, Version und Zeit ändert das Speichern.
  return untouched !== null && (Object.keys({ ...untouched, ...song }) as (keyof Song)[])
    .every((field) => field === "title" || field === "version" || field === "updated_at" || untouched[field] === song[field])
}
export const styleOf = (songId: string): Style | undefined => STYLES.find((x) => x === recall(`style-${songId}`))

/** Wählt den Stil und spielt gleich den Refrain. Ein offener Song bekommt den neuen Inhalt als einen Schritt, der sich zurücknehmen lässt. */
export async function chooseStyle(projectId: string, style: Style, titleOf: (style: Style) => string, named: (name: string) => string): Promise<void> {
  if (useEasy.getState().busy) return
  const here = stillHere()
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
  if (!here()) return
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
