export type JobState = "queued" | "running" | "post" | "done" | "failed" | "cancelled"

export interface JobInfo {
  triangles_in?: number
  triangles_out?: number
  bytes_in?: number
  bytes_out?: number
  textured?: boolean
  duration_s?: number
  height_m?: number
}

/** Ein Auftrag, wie ihn `GET /api/modules/bild3d/projects/{pid}/jobs` liefert (nie mit Dateipfaden). */
export interface Job {
  id: string
  state: JobState
  state_text: string
  progress: number
  image: string
  name: string
  created_at: number
  finished_at: number | null
  has_model: boolean
  /** Dateiname des Modells ohne Ordner (nur bei fertigen Aufträgen) – ordnet „Druck vorbereiten“ zu. */
  model_file?: string
  active: boolean
  error?: { code: string; text: string }
  info?: JobInfo
}
