import { AudioLines, FolderOpen, Grid3x3, type LucideIcon } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import type { Project } from "@/features/projects/types"
import type { SongSummary } from "../types"
import { BUTTON, CARD, INPUT, PLAIN, SOFT } from "./look"

/** Was in der einfachen Ansicht offen sein soll */
export type EasyGoal = { to: "build" | "pads" } | { to: "song"; id: string }
export type Goal = EasyGoal | { to: "studio" | "library" }

interface Props {
  /** `null`, solange die Liste lädt */
  projects: Project[] | null
  projectId: string
  songs: SongSummary[] | null
  onProject: (id: string) => void
  onGo: (goal: Goal) => void
}

/** Erste Seite: eine Frage, höchstens drei Antworten. */
export function StartPage({ projects, projectId, songs, onProject, onGo }: Props) {
  const { t, i18n } = useTranslation("tonstudio")
  const [listed, setListed] = useState(false)
  const recent = [...(songs ?? [])].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  const day = (at: string) => new Date(at).toLocaleDateString(i18n.language, { day: "numeric", month: "long" })
  const card = (key: string, Icon: LucideIcon, title: string, text: string, onClick: () => void) => (
    <button key={key} type="button" data-go={key} disabled={!projectId || songs === null} onClick={onClick} className={`${CARD} flex flex-col items-start gap-2 p-6`}>
      <Icon size={44} aria-hidden strokeWidth={1.5} className="mb-2 text-[#69d7ff]" />
      <b className="text-2xl text-[#e8eef8]">{title}</b>
      <span className={`text-base ${SOFT}`}>{text}</span>
    </button>
  )
  return (
    <main className="min-h-0 flex-1 overflow-y-auto px-5 py-8">
      <div className="mx-auto flex max-w-6xl flex-col gap-6">
        {listed ? (
          <>
            <button type="button" className={`${BUTTON} self-start`} onClick={() => setListed(false)}>‹ {t("easy_back")}</button>
            <h1 className="text-3xl font-bold text-[#e8eef8]">{t("easy_songs_title")}</h1>
            <ul className="flex flex-col gap-2">
              {recent.map((s) => (
                <li key={s.id}>
                  <button type="button" data-song={s.id} onClick={() => onGo({ to: "song", id: s.id })} className={`${CARD} flex w-full items-baseline justify-between gap-4 px-5 py-4`}>
                    <b className="min-w-0 truncate text-lg text-[#e8eef8]">{s.title}</b>
                    <span className={`shrink-0 text-sm ${SOFT}`}>{day(s.updated_at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <div>
              <h1 className="text-3xl font-bold text-[#e8eef8]">{t("easy_start_title")}</h1>
              <p className={`mt-2 text-lg ${SOFT}`}>{projects?.length === 0 ? t("easy_no_projects") : t("easy_start_text")}</p>
            </div>
            <div className="grid gap-5 md:grid-cols-3">
              {card("build", AudioLines, t("easy_build"), t("easy_build_text"), () => onGo({ to: "build" }))}
              {card("pads", Grid3x3, t("easy_pads"), t("easy_pads_text"), () => onGo({ to: "pads" }))}
              {recent.length > 0 && card("songs", FolderOpen, t("easy_continue"), t("easy_continue_text", { title: recent[0].title }), () => setListed(true))}
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2">
              {(projects?.length ?? 0) > 1 && (
                <label className={`flex items-center gap-2 text-base ${SOFT}`}>{t("easy_project")}
                  <select value={projectId} onChange={(e) => onProject(e.target.value)} className={INPUT}>
                    {projects!.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
              )}
              <button type="button" data-go="studio" className={PLAIN} onClick={() => onGo({ to: "studio" })}>{t("easy_to_studio")}</button>
              <button type="button" data-go="library" className={PLAIN} onClick={() => onGo({ to: "library" })}>{t("easy_to_library")}</button>
            </div>
          </>
        )}
      </div>
    </main>
  )
}
