import type { Job } from "./types"

/** Reine Hilfen für die Auftragsliste (ohne React, einzeln testbar). */

export function fmtBytes(n: number | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return "–"
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function fmtCount(n: number | undefined): string {
  return typeof n === "number" && Number.isFinite(n) ? n.toLocaleString("de-DE") : "–"
}

export function percent(progress: number): number {
  if (!Number.isFinite(progress)) return 0
  return Math.max(0, Math.min(100, Math.round(progress * 100)))
}

/** Bild-Name ohne Ordner. */
export function imageName(image: string): string {
  return image.split("/").filter(Boolean).pop() ?? image
}

export function canView(job: Job): boolean {
  return job.state === "done" && job.has_model
}

export function hasActive(jobs: Job[]): boolean {
  return jobs.some((j) => j.active)
}
