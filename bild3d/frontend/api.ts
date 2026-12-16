import { api } from "@/shared/api-client"
import { useAuthStore } from "@/features/auth/useAuthStore"
import type { PrepJob, PrepParams, Printer } from "./studio/types"
import type { Job } from "./types"

const BASE = "/modules/bild3d"
const P = (pid: string) => `${BASE}/projects/${encodeURIComponent(pid)}`

export interface CreateJobOptions {
  height_m?: number
  max_triangles?: number
  quality?: "fast" | "good"
}

/** Neuer Drucker (P1). `access_code` geht nur hin, die Antwort meldet nur `has_access_code`. */
export interface PrinterCreate {
  name: string
  host: string
  serial: string
  access_code: string
}

export const bild3dApi = {
  jobs: (pid: string): Promise<Job[]> => api.get<Job[]>(`${P(pid)}/jobs`),
  cancel: (pid: string, id: string): Promise<{ ok: boolean }> =>
    api.post<{ ok: boolean }>(`${P(pid)}/jobs/${encodeURIComponent(id)}/cancel`, {}),
  images: (pid: string): Promise<{ path: string; modified_at: number }[]> => api.get(`${P(pid)}/images`),
  /** Auftrag mit hochgeladenem Bild (multipart, Feld `file`). */
  createFromUpload: (pid: string, file: File, o: CreateJobOptions): Promise<{ job_id: string }> => {
    const form = new FormData()
    form.append("file", file)
    for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null) form.append(k, String(v))
    return api.postForm(`${P(pid)}/jobs`, form)
  },
  /** Auftrag mit einem Bild, das schon im Workspace liegt. */
  createFromPath: (pid: string, image: string, o: CreateJobOptions): Promise<{ job_id: string }> =>
    api.post(`${P(pid)}/jobs`, { image, ...o }),

  prepJobs: (pid: string): Promise<PrepJob[]> => api.get<PrepJob[]>(`${P(pid)}/printprep`),
  /** Druck vorbereiten für einen eigenen, fertigen Bild→3D-Auftrag (der Server sucht das Modell selbst). */
  prepCreate: (pid: string, jobId: string, p: PrepParams): Promise<{ job_id: string }> =>
    api.post(`${P(pid)}/printprep`, { job_id: jobId, ...p }),
  prepCancel: (pid: string, id: string): Promise<{ ok: boolean }> =>
    api.post(`${P(pid)}/printprep/${encodeURIComponent(id)}/cancel`, {}),

  printers: (): Promise<Printer[]> => api.get<Printer[]>(`${BASE}/printers`),
  printerCreate: (body: PrinterCreate): Promise<Printer> => api.post<Printer>(`${BASE}/printers`, body),
  printerTest: (id: string): Promise<{ ok: boolean }> => api.post(`${BASE}/printers/${encodeURIComponent(id)}/test`, {}),
  /** Steuerung (DA4), nur mit Login-Sitzung. Stop nur mit `confirm: true` (Rückfrage im Reiter). */
  printerPause: (id: string): Promise<{ ok: boolean }> => api.post(`${BASE}/printers/${encodeURIComponent(id)}/pause`, {}),
  printerResume: (id: string): Promise<{ ok: boolean }> => api.post(`${BASE}/printers/${encodeURIComponent(id)}/resume`, {}),
  printerStop: (id: string): Promise<{ ok: boolean }> =>
    api.post(`${BASE}/printers/${encodeURIComponent(id)}/stop`, { confirm: true }),
  printerSpeed: (id: string, level: number): Promise<{ ok: boolean }> =>
    api.post(`${BASE}/printers/${encodeURIComponent(id)}/speed`, { level }),
  printerLight: (id: string, on: boolean): Promise<{ ok: boolean }> =>
    api.post(`${BASE}/printers/${encodeURIComponent(id)}/light`, { on }),
}

function withToken(path: string): string {
  const token = useAuthStore.getState().token
  if (!token) return path
  return `${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`
}

/** Kamera-Standbild eines Druckers für `<img>` (Token als Query); `nonce` erzwingt ein frisches Bild. */
export function printerCameraUrl(id: string, nonce: number): string {
  return withToken(`/api${BASE}/printers/${encodeURIComponent(id)}/camera?n=${nonce}`)
}

/** Kleine JPEG-Vorschau eines Bilds im Workspace (für `<img>`, darum Token als Query). */
export function thumbUrl(pid: string, path: string): string {
  return withToken(`/api${P(pid)}/images/thumb?path=${encodeURIComponent(path)}`)
}

/** Modell-URL für Viewer und Download: Der Viewer kann keinen Header setzen, der Kern erlaubt das Token als Query. */
export function glbUrl(pid: string, id: string): string {
  return withToken(`/api${P(pid)}/jobs/${encodeURIComponent(id)}/glb`)
}

/** Ergebnisdatei eines Vorbereiten-Auftrags (`stl`, `3mf`, `json`). */
export function prepFileUrl(pid: string, id: string, kind: "stl" | "3mf" | "json"): string {
  return withToken(`/api${P(pid)}/printprep/${encodeURIComponent(id)}/file/${kind}`)
}
