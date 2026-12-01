import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitPanel } from "@/features/cockpit/CockpitPanel"
import { CockpitShell } from "@/features/cockpit/CockpitShell"
import { CockpitTopbar } from "@/features/cockpit/CockpitTopbar"
import { projectsApi } from "@/features/projects/api"
import type { Project } from "@/features/projects/types"
import { bild3dApi, glbUrl } from "./api"
import { errText, registerBild3dErrors } from "./errors"
import { JobList } from "./JobList"
import { hasActive, imageName } from "./jobView"
import type { Job } from "./types"
import { Viewer3d } from "./Viewer3d"

const POLL_MS = 5000

/** 3D-Werkstatt (E3, kleine Version): Projekt wählen, eigene Aufträge, fertiges Modell ansehen und herunterladen.
 *  Aufträge startet ein Agent mit `image_to_3d`; hier gibt es bewusst keinen Upload. */
export function Bild3dPage() {
  const { t } = useTranslation("bild3d")
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState("")
  const [jobs, setJobs] = useState<Job[]>([])
  const [selected, setSelected] = useState<Job | null>(null)
  const [error, setError] = useState("")

  useEffect(() => {
    registerBild3dErrors()
    projectsApi.list().then((ps) => {
      setProjects(ps)
      setProjectId((cur) => cur || ps[0]?.id || "")
    }).catch((e) => setError(errText(e)))
  }, [])

  const reload = useCallback(async (pid: string) => {
    if (!pid) return
    try {
      setJobs(await bild3dApi.jobs(pid))
      setError("")
    } catch (e) {
      setError(errText(e))
    }
  }, [])

  useEffect(() => {
    reload(projectId)
  }, [projectId, reload])

  function chooseProject(pid: string) {
    setSelected(null)
    setJobs([])
    setProjectId(pid)
  }

  const running = hasActive(jobs)
  useEffect(() => {
    if (!projectId || !running) return
    const timer = setInterval(() => reload(projectId), POLL_MS)
    return () => clearInterval(timer)
  }, [projectId, running, reload])

  async function cancel(job: Job) {
    try {
      await bild3dApi.cancel(projectId, job.id)
    } catch (e) {
      setError(errText(e))
    }
    reload(projectId)
  }

  const project = projects.find((p) => p.id === projectId)
  return (
    <CockpitShell title={t("title")} hideHeader className="flex h-full min-h-0 flex-col overflow-hidden bg-[rgb(var(--hh-s-grund,8_11_17))]">
      <CockpitTopbar active="/bild3d" context={project ? `${t("title")} · ${project.name}` : t("title")} />
      {error && (
        <div className="mx-[10px] mt-[10px] shrink-0 rounded-[4px] border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</div>
      )}
      <div className="grid min-h-0 flex-1 gap-[10px] overflow-y-auto p-[10px] xl:grid-cols-[minmax(320px,420px)_minmax(420px,1fr)] xl:overflow-hidden">
        <aside className="min-h-0 space-y-[10px] overflow-y-auto pr-1">
          <CockpitPanel eyebrow={t("project")}>
            <select value={projectId} onChange={(e) => chooseProject(e.target.value)} aria-label={t("select_project")}
              className="w-full rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-3 py-2 text-sm text-[#e8eef8]">
              {projects.length === 0 && <option value="">{t("no_projects")}</option>}
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </CockpitPanel>
          {projectId && (
            <CockpitPanel eyebrow={t("jobs")}>
              <JobList jobs={jobs} selectedId={selected?.id ?? null} onView={setSelected} onCancel={cancel}
                downloadHref={(j) => glbUrl(projectId, j.id)} />
            </CockpitPanel>
          )}
        </aside>
        <main className="min-h-0 overflow-y-auto">
          <CockpitPanel eyebrow={t("viewer")} className="min-h-full">
            {selected ? (
              <div className="space-y-2">
                <p className="text-sm text-[#e8eef8]">{imageName(selected.image)}</p>
                <Viewer3d key={selected.id} url={glbUrl(projectId, selected.id)} />
              </div>
            ) : (
              <p className="text-sm text-[#9aa7bc]">{t("viewer_empty")}</p>
            )}
          </CockpitPanel>
        </main>
      </div>
    </CockpitShell>
  )
}
