import { useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { Song } from "../types"
import { ExportButton } from "./export/ExportButton"
import { grab } from "./history"
import type { SongStart } from "./importStore"
import { NewSongDialog } from "./NewSongDialog"
import { ProposalsButton } from "./proposals/ProposalsButton"
import { SaveState } from "./SaveState"
import { useStudio } from "./store"
import type { StudioProps } from "./StudioView"
import { UndoButtons } from "./UndoButtons"

const field = "min-w-0 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-2 py-1.5 text-sm text-[#e8eef8] disabled:opacity-50"

/** Sichtbare Beschriftung über dem Feld: Song-Auswahl und Titel zeigen sonst nebeneinander denselben Text. */
function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex min-w-0 flex-col gap-0.5 text-[11px] text-[#9aa7bc]">{label}{children}</label>
}

interface Props extends StudioProps {
  busy: boolean
  onSong: (id: string) => void
  onFile: (file: File) => void
  onStart: (start: SongStart, title: string) => void
  onSave: () => void
}

/** Kopfzeile: Projekt, Song, Titel, Rückgängig, Speicherstand, neuer Song, Datei öffnen, MIDI sichern, Exportieren. */
export function StudioHeader({ projects, projectId, songs, busy, onProject, onSong, onFile, onStart, onSave, onChanged }: Props) {
  const { t } = useTranslation("tonstudio")
  const song = useStudio((s) => s.song)
  const input = useRef<HTMLInputElement>(null)
  const [starting, setStarting] = useState(false)
  // Den offenen Song kennt der Speicher besser als die Liste: neuer Titel, gerade angelegt
  const others = (songs ?? []).filter((s) => s.id !== song?.id)
  return (
    <header className="flex shrink-0 flex-wrap items-end gap-2 rounded-[6px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-kopf,23_33_51))] px-3 py-2">
      <Labeled label={t("project")}><select aria-label={t("select_project")} value={projectId} disabled={busy} onChange={(e) => onProject(e.target.value)} className={`${field} max-w-48`}>
        {projects.length === 0 && <option value="">{t("no_projects")}</option>}
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></Labeled>
      <Labeled label={t("song")}><select aria-label={t("song")} value={song?.id ?? ""} disabled={busy || !songs} onChange={(e) => onSong(e.target.value)} className={`${field} max-w-56`}>
        {!song && <option value="">{t("song_choose")}</option>}
        {song && <option value={song.id}>{song.title}</option>}
        {others.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
      </select></Labeled>
      {song && <TitleField key={song.id} song={song} />}
      {song && <UndoButtons />}
      <ProposalsButton />
      <SaveState onChanged={onChanged} />
      <div className="ml-auto flex flex-wrap justify-end gap-2">
        <input
          ref={input} type="file" accept=".mid,.midi,.kar,audio/midi,.musicxml,.mxl,.xml" hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ""           // sonst meldet dieselbe Datei beim zweiten Mal nichts
            if (file) onFile(file)
          }}
        />
        <CockpitButton tone="primary" data-new-song disabled={busy || !projectId} title={t("song_new_hint")} onClick={() => setStarting(true)}>{t("song_new")}</CockpitButton>
        <CockpitButton disabled={busy || !projectId} title={t("midi_open_hint")} onClick={() => input.current?.click()}>{t("midi_open")}</CockpitButton>
        <CockpitButton disabled={!song?.tracks.some((x) => x.kind === "midi")} aria-label={t("midi_save_song")} title={t("midi_save_song")} onClick={onSave}>{t("midi_save")}</CockpitButton>
        <ExportButton />
      </div>
      {starting && <NewSongDialog onStart={onStart} onClose={() => setStarting(false)} />}
    </header>
  )
}

/** Ein leeres Feld ist beim Tippen erlaubt, im Song bleibt dann der letzte Titel. */
function TitleField({ song }: { song: Song }) {
  const { t } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <Labeled label={t("song_title")}><input
      aria-label={t("song_title")} value={draft ?? song.title} maxLength={200} className={`${field} w-64 font-bold`}
      onChange={(e) => {
        setDraft(e.target.value)
        const title = e.target.value.trim()
        grab()
        if (title) change("title", (s) => (s.title === title ? s : { ...s, title }), "title")
      }}
      onBlur={() => setDraft(null)}
    /></Labeled>
  )
}
