import type { Job } from "../types"
import type { PrepJob, PrepParams } from "./types"

/** Reine Hilfen der Studio-Oberfläche (ohne React, einzeln testbar). */

/** Einträge der Auftragsleiste unten: Bild→3D und „Druck vorbereiten“ gemeinsam, laufende zuerst, dann neueste. */
export interface QueueEntry {
  kind: "create" | "prepare"
  id: string
  label: string
  state: string
  progress: number | null
  active: boolean
  createdAt: number
}

const PREP_ACTIVE = new Set(["queued", "running"])

export function queueEntries(jobs: Job[], preps: PrepJob[], limit = 8): QueueEntry[] {
  const out: QueueEntry[] = [
    ...jobs.map((j): QueueEntry => ({
      kind: "create", id: j.id, label: jobLabel(j) || j.image, state: j.state, progress: j.active ? j.progress : null,
      active: j.active, createdAt: j.created_at,
    })),
    ...preps.map((p): QueueEntry => ({
      kind: "prepare", id: p.job_id, label: fileStem(p.model), state: p.state, progress: null,
      active: PREP_ACTIVE.has(p.state), createdAt: p.created_at,
    })),
  ]
  out.sort((a, b) => Number(b.active) - Number(a.active) || b.createdAt - a.createdAt)
  return out.slice(0, limit)
}

/** Anzeigename eines Modells: Dateiname ohne Endung (eindeutig, z. B. „roboter-2“), sonst der Auftragsname. */
export function jobLabel(job: Job): string {
  return job.model_file ? fileStem(job.model_file) : job.name
}

export function fileStem(path: string): string {
  const name = path.split("/").filter(Boolean).pop() ?? path
  return name.replace(/\.[^.]+$/, "")
}

/** Vorbereitungen zu einem Bild→3D-Auftrag: gleiche Modelldatei (`model_file`), neueste zuerst. */
export function prepsForJob(job: Job | null, preps: PrepJob[]): PrepJob[] {
  if (!job?.model_file) return []
  return preps
    .filter((p) => (p.model.split("/").pop() ?? "") === job.model_file)
    .sort((a, b) => b.created_at - a.created_at)
}

/** Grenzen wie im Server (`printprep_tools.py`), damit die Oberfläche nichts schickt, was abgelehnt wird. */
export const PREP_LIMITS = {
  height_mm: [1, 325], voxel_mm: [0.1, 5], base_mm: [0, 20], hollow_mm: [0, 10],
} as const satisfies Record<keyof PrepParams, readonly [number, number]>

export const PREP_DEFAULTS: PrepParams = { height_mm: 80, voxel_mm: 0.4, base_mm: 0, hollow_mm: 0 }

/** Eingaben prüfen; gibt die Namen der ungültigen Felder zurück (leer = alles gut). */
export function invalidPrepFields(p: PrepParams): (keyof PrepParams)[] {
  return (Object.keys(PREP_LIMITS) as (keyof PrepParams)[]).filter((k) => {
    const v = p[k]
    const [lo, hi] = PREP_LIMITS[k]
    return !Number.isFinite(v) || v < lo || v > hi
  })
}

/** Grenzen fürs Erzeugen (wie `tools.py`): Dreiecke 1 000–100 000, Höhe in Metern > 0 und ≤ 100. */
export const CREATE_LIMITS = { triangles: [1000, 100_000], heightM: [0.001, 100] } as const

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

/** Restzeit des Druckers (Minuten) lesbar. */
export function fmtMinutes(min: number | undefined): string {
  if (typeof min !== "number" || !Number.isFinite(min) || min < 0) return "–"
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  return h > 0 ? `${h} h ${m} min` : `${m} min`
}

/** Rückgängig/Wiederholen für Einstellungen im Browser (kleiner Verlauf, unveränderliche Einträge). */
export interface History<T> { past: T[]; present: T; future: T[] }

export function historyInit<T>(present: T): History<T> {
  return { past: [], present, future: [] }
}

export function historyPush<T>(h: History<T>, next: T, max = 50): History<T> {
  if (JSON.stringify(next) === JSON.stringify(h.present)) return h
  return { past: [...h.past, h.present].slice(-max), present: next, future: [] }
}

export function historyUndo<T>(h: History<T>): History<T> {
  if (h.past.length === 0) return h
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] }
}

export function historyRedo<T>(h: History<T>): History<T> {
  if (h.future.length === 0) return h
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) }
}

/** Fehlertext für Menschen: Der Server hängt an den festen Satz das Detail in Klammern an (`errors.py` `text()`), das
 *  oft denselben Hinweis wiederholt. Angezeigt wird der Satz; Detail und Code stehen im Tooltip. */
export function errorParts(err: { code?: string; text?: string } | undefined): { main: string; detail: string } {
  const text = (err?.text ?? "").trim()
  const m = /^(.*?[.!?])\s*\((.+)\)$/s.exec(text)
  const main = m ? m[1] : text
  const detail = [m ? m[2] : "", err?.code ?? ""].filter(Boolean).join(" · ")
  return { main, detail }
}
