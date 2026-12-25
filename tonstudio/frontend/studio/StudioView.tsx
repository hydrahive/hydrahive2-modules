import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react"
import { useTranslation } from "react-i18next"
import { CockpitPanel } from "@/features/cockpit/CockpitPanel"
import type { Project } from "@/features/projects/types"
import leerBild from "../assets/leer.webp"
import { songToMidi } from "../midi/fromSong"
import type { Song, SongSummary, Track } from "../types"
import { Arrange } from "./Arrange"
import { download, midiFileName } from "./facts"
import { useEditNotice } from "./blockActions"
import { failureText } from "./failure"
import { ImportStatus } from "./ImportStatus"
import { useImport, type SongStart } from "./importStore"
import { Inspector } from "./Inspector"
import { LowerPanel } from "./LowerPanel"
import { useLower } from "./lowerStore"
import { recall, remember } from "./memory"
import { close as closePlayer, position, seek, setLoop, usePlayer } from "./player"
import { ArrangementHint } from "./proposals/ArrangementHint"
import { KeysPanel } from "./record/KeysPanel"
import { useKeys } from "./record/keysModel"
import { MicNotice } from "./record/MicNotice"
import { useInputTrack } from "./record/RecordGroup"
import { SectionFlow } from "./SectionFlow"
import { SongFacts } from "./SongFacts"
import { BUILTIN, useSounds } from "./soundStore"
import { useStudio } from "./store"
import { StartChoices } from "./StartChoices"
import { StudioHeader } from "./StudioHeader"
import { TimelineController } from "./timeline/controller"
import { TransportBar } from "./TransportBar"
import { useWide } from "./wide"

export interface StudioProps {
  projects: Project[]
  projectId: string
  /** `null`, solange die Liste des Projekts lädt */
  songs: SongSummary[] | null
  onProject: (id: string) => void
  onChanged: () => void
}

/** Karte und Dialog sind nach der Wahl weg, der Fokus stünde sonst am Seitenanfang. Er geht zum Abspielen, ohne Spuren zu „Neuer Song“. */
const keepFocus = () => requestAnimationFrame(() => {
  if (document.activeElement && document.activeElement !== document.body) return
  document.querySelector<HTMLElement>("[data-play]:enabled")?.focus()
  if (document.activeElement === document.body) document.querySelector<HTMLElement>("[data-new-song]")?.focus()
})
/** Ein offener Dialog liegt darüber: Was dort losgelassen wird, ist keine MIDI-Datei für das Studio. */
const covered = () => document.querySelector("[aria-modal='true']") !== null
const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files")

function Keys({ song }: { song: Song }) {
  const track = useInputTrack(song)
  const open = useKeys((s) => s.open)
  return open && track ? <KeysPanel key={track.id} track={track} /> : null
}

/** Studio: ein Song mit Transportleiste, Spuren und Zeitachse. */
export function StudioView(props: StudioProps) {
  const { t, i18n } = useTranslation("tonstudio")
  const { projectId, songs, onChanged } = props
  const song = useStudio((s) => s.song)
  const state = usePlayer((s) => s.state)
  const loop = usePlayer((s) => s.loop)
  const player = useMemo(() => ({ state, loop, position, seek, setLoop }), [state, loop])
  const busy = useImport((s) => s.step !== null)
  const runImport = useImport((s) => s.run)
  const beginSong = useImport((s) => s.begin)
  const [error, setError] = useState("")
  const [over, setOver] = useState(false)
  const wide = useWide()
  const lower = useLower((s) => s.open)
  const keys = useKeys((s) => s.open)
  const big = useLower((s) => s.open && s.big) && wide
  /** Das große Launchpad braucht die Höhe für seine 64 Pads. */
  const pads = useLower((s) => s.tab === "launch") && big
  /** In niedrigen Fenstern fehlt der offenen Pianorolle sonst die Höhe für die Noten. */
  const notes = useLower((s) => s.open && s.tab === "piano") && wide
  /** Die Kurven hängen an der Zeitachse: Groß lässt sie stehen, auf niedrigen Fenstern nur Lineal und Leisten. */
  const curves = useLower((s) => s.tab === "automation") && big
  // Gehört dem Song und nicht der Zeitachse: Macht der Editor sich groß, bleiben Zoom und Stelle erhalten.
  const timeline = useMemo(() => ({ songId: song?.id, controller: new TimelineController() }), [song?.id])
  const failed = (e: unknown) => setError(failureText(e, i18n.language, t("offline")))

  async function openSong(id: string) {
    setError("")
    try {
      if (await useStudio.getState().open(projectId, id)) onChanged()      // der vorige Song kann jetzt anders heißen
      else if (useStudio.getState().status !== "saved") setError(t("studio_blocked"))
    } catch (e) {
      failed(e)
    }
  }

  // Bibliothek, andere Seite oder Abmelden: Stille
  useEffect(() => closePlayer, [])

  // Beim Öffnen der Ansicht: offenen Song auffrischen, sonst den zuletzt benutzten holen
  useEffect(() => {
    if (!songs) return
    const studio = useStudio.getState()
    if (studio.song) {
      if (studio.status === "saved") studio.refresh().catch(failed)
      else void studio.flush()
      return
    }
    const last = recall(`song-${projectId}`)
    if (!useImport.getState().step && songs.some((s) => s.id === last)) void openSong(last)
    // Nur wenn die Liste neu da ist, nicht bei jedem Zeichnen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songs])

  useEffect(() => {
    const { projectId: owner, song: open } = useStudio.getState()
    if (open) remember(`song-${owner}`, open.id)
  }, [song?.id])

  // Namen der benutzten Klänge und ob ihre Klangbänke noch da sind. Ohne Antwort bleiben die Nummern stehen.
  const used = [...new Set(song?.tracks.map((x) => (x.kind === "midi" ? x.instrument.soundfont : BUILTIN)))].sort().join(" ")
  useEffect(() => {
    const { load, need } = useSounds.getState()
    load(projectId).then(() => {
      const { banks } = useSounds.getState()
      const known = used.split(" ").filter((id) => id && (id === BUILTIN || banks?.some((b) => b.id === id)))
      return Promise.all(known.map(need))
    }).catch(() => undefined)
  }, [projectId, song?.id, used])

  async function openFile(file: File) {
    setError("")
    if (await runImport(projectId, file)) onChanged()
  }

  /** Ohne Titel heißt der Song wie seine Vorlage. */
  async function startSong(start: SongStart, title = "") {
    setError("")
    if (await beginSong(projectId, start, title || (start === "blank" ? t("song_new") : t(`template_${start}`)))) onChanged()
    keepFocus()
  }

  /** Bleibt dieselbe Funktion, solange die Sprache gleich ist: Sonst zeichnet jeder Regler-Zug alle Spuren neu. */
  const save = useCallback((track?: Track) => {
    const open = useStudio.getState().song
    if (!open) return
    setError("")
    try {
      download(songToMidi(open, track && { trackIds: [track.id] }), midiFileName(open.title, track?.name), "audio/midi")
      if ((track ? [track] : open.tracks).some((x) => x.kind === "midi" && x.pads)) useEditNotice.setState({ error: null, hint: "midi_samples" })
    } catch (e) {
      setError(failureText(e, i18n.language, t("offline")))
    }
  }, [i18n.language, t])

  function drop(e: DragEvent) {
    if (!hasFiles(e)) return
    e.preventDefault()
    setOver(false)
    if (busy || !projectId || covered()) return
    if (e.dataTransfer.files.length > 1) return setError(t("midi_one"))
    const file = e.dataTransfer.files[0]
    if (file) void openFile(file)
  }

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col gap-[10px] overflow-y-auto p-[10px]"
      onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(!covered()) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) }}
      onDrop={drop}
    >
      <StudioHeader {...props} busy={busy} onSong={openSong} onFile={openFile} onStart={startSong} onSave={() => save()} />
      <ImportStatus />
      <MicNotice />
      {error && <p role="alert" className="rounded-[4px] border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>}
      {song ? (
        <>
          <TransportBar song={song} />
          {/* Die Abschnitte stehen auch über der Zeitachse. */}
          {!pads && !curves && (
            <div data-song-rows className={notes ? "contents [@media(max-height:999px)]:hidden" : "contents"}>
              <SongFacts key={`facts-${song.id}`} song={song} />
              <SectionFlow key={`flow-${song.id}`} sections={song.sections} />
              <ArrangementHint sections={song.sections} />
            </div>
          )}
          {(!big || curves) && (
            <div key={song.id} className={`flex gap-[10px] ${curves ? "h-[180px] shrink-0 [@media(min-height:850px)]:h-[250px]" : !wide ? "shrink-0" : lower || keys ? `${notes ? "min-h-[180px] [@media(min-height:850px)]:min-h-[240px]" : "min-h-[240px]"} flex-1` : "min-h-[370px] flex-1"}`}>
              <Arrange song={song} controller={timeline.controller} onSave={save} player={player} />
              {wide && <Inspector song={song} />}
            </div>
          )}
          <LowerPanel controller={timeline.controller} />
          <Keys song={song} />
        </>
      ) : (
        <CockpitPanel className="flex-[1_0_auto]" bodyClassName="grid place-items-center">
          <div className="flex w-full max-w-4xl flex-col items-center gap-2 py-2 text-center">
            <img src={leerBild} alt="" draggable={false} className="h-28 w-28 select-none object-contain [@media(max-height:999px)]:h-14 [@media(max-height:999px)]:w-14" />
            <h2 className="text-lg font-black text-[#e8eef8]">{t("studio_empty_title")}</h2>
            <p className="max-w-3xl text-sm text-[#9aa7bc]">{t("studio_empty_text")}</p>
            {projectId && <StartChoices busy={busy} onStart={startSong} />}
          </div>
        </CockpitPanel>
      )}
      {over && (
        <div aria-hidden className="pointer-events-none absolute inset-[10px] z-10 grid place-items-center rounded-[6px] border-2 border-dashed border-[#69d7ff] bg-black/60 text-lg font-black text-[#c8f2ff]">
          {t("midi_drop")}
        </div>
      )}
    </div>
  )
}
