import { Suspense, useCallback, useEffect, useState, type ComponentType } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { CockpitPanel } from "@/features/cockpit/CockpitPanel"
import { CockpitShell } from "@/features/cockpit/CockpitShell"
import { CockpitTopbar } from "@/features/cockpit/CockpitTopbar"
import { projectsApi } from "@/features/projects/api"
import type { Project } from "@/features/projects/types"
import { lazyPage, PageLoading } from "@/shared/lazyPage"
import { tonstudioApi } from "./api"
import { errText, registerTonstudioErrors } from "./errors"
import { GenerateDialog } from "./GenerateDialog"
import type { EasyProps } from "./easy/EasyStudio"
import { StartPage, type EasyGoal, type Goal } from "./easy/StartPage"
import { Library } from "./Library"
import { SongList } from "./SongList"
import { useImport } from "./studio/importStore"
import { recall, remember } from "./studio/memory"
import { dropForeignSong, useStudio } from "./studio/store"
import type { StudioProps } from "./studio/StudioView"
import { registerTonstudioTexts } from "./texts"
import type { LibraryItem, SongSummary } from "./types"

// Beim Laden der Seite, also vor ihrem ersten Rendern.
registerTonstudioTexts()

// Das Studio lädt erst beim Öffnen nach, die Bibliothek bleibt schlank.
const StudioView = lazyPage(() => import("./studio/StudioView"), "StudioView") as ComponentType<StudioProps>
const EasyStudio = lazyPage(() => import("./easy/EasyStudio"), "EasyStudio") as ComponentType<EasyProps>
const VIEWS = ["studio", "library"] as const
/** `start`: die erste Seite, `easy`: der einfache Weg. Studio und Bibliothek zeigen alles. */
type View = (typeof VIEWS)[number] | "start" | "easy"

/** Studio oder Bibliothek bleiben offen, wenn man die Seite neu lädt. Wer sie verlässt und wiederkommt, beginnt auf der Startseite. */
const OPEN = "tonstudio-open"
function recallOpen(): View | undefined {
  try { return VIEWS.find((v) => v === sessionStorage.getItem(OPEN)) } catch { return undefined }
}
function rememberOpen(view: View | null): void {
  try {
    if (VIEWS.some((v) => v === view)) sessionStorage.setItem(OPEN, view!)
    else sessionStorage.removeItem(OPEN)
  } catch { /* gesperrter Speicher: dann eben die Startseite */ }
}

/** Das Tonstudio beginnt immer mit einer Frage (easy/StartPage). Studio und Bibliothek liegen dahinter.
 *  Cockpit-Seite (nav cockpit:true → der Kern rendert ohne Theme-Rahmen, das Gerüst kommt von hier:
 *  CockpitShell + CockpitTopbar + Raster links/Mitte/rechts wie Projekt-Cockpit). Umschalter: Studio (Songs mit
 *  Noten) oder Bibliothek (Songs verwalten, Clips). */
export function TonstudioPage() {
  const { t } = useTranslation("tonstudio")
  /** `null`, solange die Liste lädt */
  const [loadedProjects, setProjects] = useState<Project[] | null>(null)
  const projects = loadedProjects ?? []
  const [projectId, setProjectId] = useState("")
  const [songs, setSongs] = useState<SongSummary[]>([])
  const [trash, setTrash] = useState<SongSummary[]>([])
  const [library, setLibrary] = useState<LibraryItem[]>([])
  /** Projekt, zu dem die Listen gehören */
  const [loadedFor, setLoadedFor] = useState("")
  const [error, setError] = useState("")
  const [view, setView] = useState<View>(() => recallOpen() ?? "start")
  const [goal, setGoal] = useState<EasyGoal>({ to: "build" })
  const waiting = useStudio((s) => s.status !== "saved")
  const importing = useImport((s) => s.step !== null)

  useEffect(() => {
    registerTonstudioErrors()
    dropForeignSong()
    projectsApi.list().then((ps) => {
      setProjects(ps)
      // Zuerst das Projekt des offenen Songs, dann das zuletzt benutzte
      const wanted = [useStudio.getState().projectId, recall("project")].find((id) => ps.some((p) => p.id === id))
      setProjectId((cur) => cur || wanted || ps[0]?.id || "")
    }).catch((e) => setError(errText(e)))
  }, [])

  // Beim Neuladen läuft das Aufräumen nicht, beim Wechsel auf eine andere Seite schon.
  useEffect(() => { rememberOpen(view); return () => rememberOpen(null) }, [view])

  const reload = useCallback(async (pid: string) => {
    if (!pid) return
    setError("")
    try {
      const [s, tr, lib] = await Promise.all([tonstudioApi.songs(pid), tonstudioApi.trash(pid), tonstudioApi.library(pid)])
      setSongs(s)
      setTrash(tr)
      setLibrary(lib)
      setLoadedFor(pid)
    } catch (e) {
      setError(errText(e))
    }
  }, [])

  useEffect(() => {
    reload(projectId)
  }, [projectId, reload])

  const project = projects.find((p) => p.id === projectId)
  const changed = () => reload(projectId)

  /** Der offene Song gehört zum bisherigen Projekt: erst speichern und schließen, dann wechseln. */
  async function selectProject(id: string) {
    if (!(await useStudio.getState().close())) return setError(t("studio_blocked"))
    remember("project", id)
    setProjectId(id)
  }

  async function selectView(next: View) {
    if (next === view) return
    if (next === "library") await useStudio.getState().flush()
    setView(next)
    changed()
  }

  function go(next: Goal) {
    const { to } = next
    if (to === "studio" || to === "library") return void selectView(to)
    setGoal("id" in next ? next : { to: to as "build" | "pads" })
    setView("easy")
  }

  return (
    <CockpitShell title={t("title")} hideHeader className="flex h-full min-h-0 flex-col overflow-hidden bg-[rgb(var(--hh-s-grund,8_11_17))]">
      <CockpitTopbar active="/tonstudio" context={project ? `${t("title")} · ${project.name}` : t("title")} />
      {error && (
        <div className="mx-[10px] mt-[10px] shrink-0 rounded-[4px] border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
          {error}
        </div>
      )}
      {view === "start" && <StartPage projects={loadedProjects} projectId={projectId} songs={loadedFor === projectId && projectId ? songs : null} onProject={(id) => void selectProject(id)} onGo={go} />}
      {view === "easy" && (
        <Suspense fallback={<PageLoading />}>
          <EasyStudio projectId={projectId} goal={goal} known={songs.map((s) => s.id)} onHome={() => setView("start")} onStudio={() => void selectView("studio")} onChanged={changed} />
        </Suspense>
      )}
      {(view === "studio" || view === "library") && <div role="group" aria-label={t("view")} className="mx-[10px] mt-[10px] flex shrink-0 gap-1">
        <CockpitButton data-home className="mr-3" onClick={() => { void useStudio.getState().flush(); changed(); setView("start") }}>‹ {t("easy_home")}</CockpitButton>
        {VIEWS.map((v) => (
          <CockpitButton key={v} tone={view === v ? "primary" : "default"} aria-pressed={view === v} onClick={() => selectView(v)}>
            {t(`view_${v}`)}
            {v === "studio" && view !== v && waiting && (
              <span role="img" aria-label={t("view_waiting")} title={t("view_waiting")} className="ml-1.5 text-amber-300">●</span>
            )}
          </CockpitButton>
        ))}
      </div>}
      {view === "studio" && (
        <Suspense fallback={<PageLoading />}>
          <StudioView
            projects={projects} projectId={projectId} songs={loadedFor === projectId ? songs : null}
            onProject={selectProject} onChanged={changed}
          />
        </Suspense>
      )}
      {view === "library" && (
      <div className="grid min-h-0 flex-1 gap-[10px] overflow-y-auto p-[10px] xl:grid-cols-[280px_minmax(420px,1fr)_380px] xl:overflow-hidden">
        <aside className="min-h-0 space-y-[10px] overflow-y-auto pr-1">
          <CockpitPanel eyebrow={t("project")}>
            <select
              value={projectId}
              onChange={(e) => selectProject(e.target.value)}
              disabled={importing}
              aria-label={t("select_project")}
              className="w-full rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-3 py-2 text-sm text-[#e8eef8]"
            >
              {projects.length === 0 && <option value="">{t("no_projects")}</option>}
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <p className="mt-2 text-xs text-[#9aa7bc]">{t("m1_hint")}</p>
          </CockpitPanel>
          {projectId && (
            <CockpitPanel eyebrow={t("songs")}>
              <SongList projectId={projectId} songs={songs} trash={trash} onChanged={changed} />
            </CockpitPanel>
          )}
        </aside>

        <main className="min-h-0 overflow-y-auto">
          {projectId && (
            <CockpitPanel eyebrow={t("library")} className="min-h-full">
              <Library projectId={projectId} items={library} onChanged={changed} />
            </CockpitPanel>
          )}
        </main>

        <aside className="min-h-0 overflow-y-auto pl-1">
          {projectId && (
            <CockpitPanel eyebrow={t("generate")}>
              <GenerateDialog projectId={projectId} onDone={changed} />
            </CockpitPanel>
          )}
        </aside>
      </div>
      )}
    </CockpitShell>
  )
}
