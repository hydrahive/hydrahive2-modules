import { useCallback, useEffect, useState } from "react"
import { projectsApi } from "@/features/projects/api"
import type { Project } from "@/features/projects/types"
import { bild3dApi } from "../api"
import { errText } from "../errors"
import type { Job } from "../types"
import type { PrepJob, Printer } from "./types"

const POLL_MS = 4000

/** Daten des Studios: Projekte, Bild→3D-Aufträge, Vorbereitungen, Drucker. Läuft etwas, wird alle paar Sekunden neu
 *  geladen; sonst nur auf Anstoß (`reload`). */
export function useStudioData() {
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState("")
  const [jobs, setJobs] = useState<Job[]>([])
  const [preps, setPreps] = useState<PrepJob[]>([])
  const [printers, setPrinters] = useState<Printer[]>([])
  const [error, setError] = useState("")

  useEffect(() => {
    projectsApi.list().then((ps) => {
      setProjects(ps)
      setProjectId((cur) => cur || ps[0]?.id || "")
    }).catch((e) => setError(errText(e)))
    bild3dApi.printers().then(setPrinters).catch(() => setPrinters([]))
  }, [])

  const reload = useCallback(async (pid: string) => {
    if (!pid) return
    try {
      const [j, p] = await Promise.all([bild3dApi.jobs(pid), bild3dApi.prepJobs(pid).catch(() => [] as PrepJob[])])
      setJobs(j)
      setPreps(p)
      setError("")
    } catch (e) {
      setError(errText(e))
    }
  }, [])

  const reloadPrinters = useCallback(() => {
    bild3dApi.printers().then(setPrinters).catch(() => setPrinters([]))
  }, [])

  useEffect(() => { reload(projectId) }, [projectId, reload])

  const running = jobs.some((j) => j.active) || preps.some((p) => p.state === "queued" || p.state === "running")
  useEffect(() => {
    if (!projectId || !running) return
    const timer = setInterval(() => reload(projectId), POLL_MS)
    return () => clearInterval(timer)
  }, [projectId, running, reload])

  const chooseProject = (pid: string) => {
    setJobs([])
    setPreps([])
    setProjectId(pid)
  }

  return { projects, projectId, chooseProject, jobs, preps, printers, error, setError, reload, reloadPrinters }
}
