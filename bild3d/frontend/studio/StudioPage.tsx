import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitShell } from "@/features/cockpit/CockpitShell"
import { CockpitTopbar } from "@/features/cockpit/CockpitTopbar"
import { bild3dApi, glbUrl, prepFileUrl } from "../api"
import { errText, registerBild3dErrors } from "../errors"
import type { Job } from "../types"
import { CreateTab } from "./CreateTab"
import { JobBar } from "./JobBar"
import { ModelProps } from "./ModelProps"
import { ModelsTab } from "./ModelsTab"
import { PrepareTab } from "./PrepareTab"
import { PrepReportPanel } from "./PrepReportPanel"
import { PrinterTab } from "./PrinterTab"
import { VIEW_KEYS, type ViewKey } from "./sceneMath"
import { StudioScene, type ModelInfo, type SceneSource } from "./StudioScene"
import {
  historyInit, historyPush, historyRedo, historyUndo, PREP_DEFAULTS, prepsForJob, queueEntries, type QueueEntry,
} from "./studioView"
import type { PrepParams, TabId } from "./types"
import { Note, Section } from "./ui"
import { useStudioData } from "./useStudioData"

const TABS: { id: TabId; later?: string }[] = [
  { id: "models" }, { id: "create" }, { id: "prepare" }, { id: "colors", later: "G2" }, { id: "edit", later: "S5" },
  { id: "printer" },
]
const selectCls = "rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-2 py-1 text-xs text-[#e8eef8]"

/** 3D-Studio (G1): Reiter oben, eine gemeinsame Szene in der Mitte, Werkzeuge links, Eigenschaften rechts,
 *  Auftragsleiste unten. Zieldokument `ziele/bild3d-studio.md` 4.1. */
export function StudioPage() {
  const { t } = useTranslation("bild3d")
  const d = useStudioData()
  const [tab, setTab] = useState<TabId>("models")
  const [selected, setSelected] = useState<Job | null>(null)
  const [info, setInfo] = useState<ModelInfo | null>(null)
  const [view, setView] = useState<ViewKey>("0")
  const [viewNonce, setViewNonce] = useState(0)
  const [showAfter, setShowAfter] = useState(true)
  const [hist, setHist] = useState(() => historyInit<PrepParams>(PREP_DEFAULTS))
  const [prepBusy, setPrepBusy] = useState(false)
  const [prepMsg, setPrepMsg] = useState<{ tone: "info" | "bad"; text: string } | null>(null)

  useEffect(() => { registerBild3dErrors() }, [])
  useEffect(() => { setSelected(null) }, [d.projectId])
  // Ausgewählten Auftrag frisch halten (Zustand ändert sich beim Neuladen).
  const current = useMemo(() => (selected ? d.jobs.find((j) => j.id === selected.id) ?? selected : null), [selected, d.jobs])
  const preps = useMemo(() => prepsForJob(current, d.preps), [current, d.preps])
  const latestPrep = preps[0] ?? null
  // Für Nachher/Downloads zählt die letzte ERFOLGREICHE Vorbereitung; ein späterer Fehlschlag verdeckt sie nicht.
  const donePrep = preps.find((p) => p.state === "done") ?? null
  const hasAfter = tab === "prepare" && donePrep !== null

  const source: SceneSource | null = useMemo(() => {
    if (!current || current.state !== "done" || !current.has_model) return null
    if (hasAfter && showAfter && donePrep) {
      return { url: prepFileUrl(d.projectId, donePrep.job_id, "stl"), kind: "stl", unitToMm: 1, zUp: true }
    }
    // Im Reiter „Druck vorbereiten“ steht das Original in der Zielhöhe da (sonst 1 m gegen 82 mm, kein Vergleich).
    const target = tab === "prepare" ? (donePrep?.report?.size_mm?.[2] ?? hist.present.height_mm) : null
    return { url: glbUrl(d.projectId, current.id), kind: "glb", unitToMm: 1000, targetHeightMm: target }
  }, [current, hasAfter, showAfter, donePrep, d.projectId, tab, hist.present.height_mm])

  // Tasten: 0–6 Sichten, Strg+Z / Strg+Y (bzw. Strg+Umschalt+Z) für die Einstellungen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); setHist((h) => (e.shiftKey ? historyRedo(h) : historyUndo(h))); return }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); setHist(historyRedo); return }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (VIEW_KEYS as readonly string[]).includes(e.key)) {
        setView(e.key as ViewKey)
        setViewNonce((n) => n + 1)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  function select(job: Job) {
    setSelected(job)
    setPrepMsg(null)
    // Formular mit den Werten der letzten Vorbereitung dieses Modells füllen (sonst Standardwerte).
    const last = prepsForJob(job, d.preps)[0]?.params
    setHist(historyInit<PrepParams>({ ...PREP_DEFAULTS, ...(last ?? {}) }))
  }

  async function cancelEntry(e: QueueEntry) {
    try {
      if (e.kind === "create") await bild3dApi.cancel(d.projectId, e.id)
      else await bild3dApi.prepCancel(d.projectId, e.id)
    } catch (err) {
      d.setError(errText(err))
    }
    d.reload(d.projectId)
  }

  async function startPrep() {
    if (!current) return
    setPrepBusy(true)
    setPrepMsg(null)
    try {
      await bild3dApi.prepCreate(d.projectId, current.id, hist.present)
      setPrepMsg({ tone: "info", text: t("studio.prepare_started") })
      setShowAfter(true)
      d.reload(d.projectId)
    } catch (e) {
      setPrepMsg({ tone: "bad", text: errText(e) })
    } finally {
      setPrepBusy(false)
    }
  }

  const later = TABS.find((x) => x.id === tab)?.later
  const project = d.projects.find((p) => p.id === d.projectId)
  return (
    <CockpitShell title={t("title")} hideHeader className="flex h-full min-h-0 flex-col overflow-hidden bg-[rgb(var(--hh-s-grund,8_11_17))]">
      <CockpitTopbar active="/bild3d" context={project ? `${t("title")} · ${project.name}` : t("title")} />
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[rgb(var(--hh-s-rand,42_54_75))] px-3 py-1.5">
        <select value={d.projectId} onChange={(e) => d.chooseProject(e.target.value)} aria-label={t("select_project")} className={selectCls}>
          {d.projects.length === 0 && <option value="">{t("no_projects")}</option>}
          {d.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <nav role="tablist" aria-label={t("studio.tabs")} className="flex flex-wrap gap-1">
          {TABS.map((x) => (
            <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} data-tab={x.id} onClick={() => setTab(x.id)}
              className={`rounded-[4px] px-3 py-1 text-xs font-bold ${tab === x.id ? "bg-[#163248] text-[#c8f2ff]" : "text-[#9aa7bc] hover:bg-white/5 hover:text-[#e8eef8]"}`}>
              {t(`studio.tab_${x.id}`)}{x.later ? <span className="ml-1 text-[10px] font-normal opacity-70">({t("studio.soon")})</span> : null}
            </button>
          ))}
        </nav>
      </div>
      {d.error && <div className="mx-3 mt-2 shrink-0 rounded-[4px] border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{d.error}</div>}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)_280px]">
        <aside className="min-h-0 overflow-y-auto border-r border-[rgb(var(--hh-s-rand,42_54_75))]" data-testid="bild3d-tools">
          {tab === "models" && <ModelsTab jobs={d.jobs} selectedId={current?.id ?? null} onSelect={select}
            onCancel={(j) => cancelEntry({ kind: "create", id: j.id } as QueueEntry)} downloadHref={(j) => glbUrl(d.projectId, j.id)} />}
          {tab === "create" && <CreateTab projectId={d.projectId} onCreated={() => d.reload(d.projectId)} />}
          {tab === "prepare" && <PrepareTab job={current?.has_model ? current : null} params={hist.present}
            onParams={(p) => setHist((h) => historyPush(h, p))} busy={prepBusy} onStart={startPrep} message={prepMsg} />}
          {tab === "printer" && <PrinterTab printers={d.printers} onChanged={d.reloadPrinters} />}
          {later && <Section title={t(`studio.tab_${tab}`)}><Note>{t("studio.later", { stage: later })}</Note></Section>}
        </aside>
        <main className="relative min-h-[360px]">
          <StudioScene source={source} view={view} viewNonce={viewNonce} onInfo={setInfo} />
          <div className="absolute right-2 top-2 flex flex-wrap gap-1" aria-label={t("studio.views")}>
            {VIEW_KEYS.map((k) => (
              <button key={k} type="button" title={t(`studio.view_${k}`)} onClick={() => { setView(k); setViewNonce((n) => n + 1) }}
                className={`h-6 min-w-6 rounded-[4px] border px-1 text-[11px] ${view === k ? "border-[#69d7ff]/60 text-[#c8f2ff]" : "border-[rgb(var(--hh-s-rand,42_54_75))] text-[#9aa7bc]"} bg-black/30`}>{k}</button>
            ))}
          </div>
          {hasAfter && (
            <div className="absolute left-2 top-2 flex overflow-hidden rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-black/40 text-[11px]" data-testid="bild3d-before-after">
              <button type="button" onClick={() => setShowAfter(false)} aria-pressed={!showAfter} className={`px-2 py-1 ${!showAfter ? "bg-[#163248] text-[#c8f2ff]" : "text-[#9aa7bc]"}`}>{t("studio.before")}</button>
              <button type="button" onClick={() => setShowAfter(true)} aria-pressed={showAfter} className={`px-2 py-1 ${showAfter ? "bg-[#163248] text-[#c8f2ff]" : "text-[#9aa7bc]"}`}>{t("studio.after")}</button>
            </div>
          )}
          {tab === "prepare" && (
            <div className="absolute bottom-8 right-2 flex gap-1 text-[11px]">
              <button type="button" disabled={!hist.past.length} onClick={() => setHist(historyUndo)} title={t("studio.undo")}
                className="rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-black/40 px-2 py-1 text-[#e8eef8] disabled:opacity-40">↶ {t("studio.undo")}</button>
              <button type="button" disabled={!hist.future.length} onClick={() => setHist(historyRedo)} title={t("studio.redo")}
                className="rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-black/40 px-2 py-1 text-[#e8eef8] disabled:opacity-40">↷ {t("studio.redo")}</button>
            </div>
          )}
        </main>
        <aside className="min-h-0 overflow-y-auto border-l border-[rgb(var(--hh-s-rand,42_54_75))]" data-testid="bild3d-props">
          <ModelProps job={current} info={source ? info : null} />
          {tab === "prepare" && current && (
            <>
              {latestPrep && latestPrep !== donePrep && <PrepReportPanel prep={latestPrep} showing="before" fileHref={() => "#"} />}
              {(donePrep || !latestPrep) && <PrepReportPanel prep={donePrep} showing={showAfter ? "after" : "before"}
                fileHref={(k) => (donePrep ? prepFileUrl(d.projectId, donePrep.job_id, k) : "#")} />}
            </>
          )}
        </aside>
      </div>
      <footer className="shrink-0 border-t border-[rgb(var(--hh-s-rand,42_54_75))]" aria-label={t("studio.bar")}>
        <JobBar entries={queueEntries(d.jobs, d.preps)} onCancel={cancelEntry} />
      </footer>
    </CockpitShell>
  )
}
