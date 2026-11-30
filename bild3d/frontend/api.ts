import { api } from "@/shared/api-client"
import { useAuthStore } from "@/features/auth/useAuthStore"
import type { Job } from "./types"

const BASE = "/modules/bild3d"
const P = (pid: string) => `${BASE}/projects/${encodeURIComponent(pid)}`

export const bild3dApi = {
  jobs: (pid: string): Promise<Job[]> => api.get<Job[]>(`${P(pid)}/jobs`),
  cancel: (pid: string, id: string): Promise<{ ok: boolean }> =>
    api.post<{ ok: boolean }>(`${P(pid)}/jobs/${encodeURIComponent(id)}/cancel`, {}),
}

/** Modell-URL für Viewer und Download: Der Viewer kann keinen Header setzen, der Kern erlaubt das Token als Query. */
export function glbUrl(pid: string, id: string): string {
  const token = useAuthStore.getState().token
  const t = token ? `?token=${encodeURIComponent(token)}` : ""
  return `/api${P(pid)}/jobs/${encodeURIComponent(id)}/glb${t}`
}
