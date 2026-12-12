import { api } from "@/shared/api-client"

const BASE = "/modules/homeassistant"

export interface HAState {
  entity_id: string
  state: string
  name: string
  domain: string
  unit?: string | null
  device_class?: string | null
  icon?: string | null
  last_changed?: string | null
  attributes: Record<string, unknown>
}

export interface HATestResult {
  ok: boolean
  message?: string
  config?: {
    location_name?: string
    version?: string
    time_zone?: string
    state?: string
  }
}

export interface HAFavorite {
  id: number
  entity_id: string
}

export type ServerStatus =
  | "idle" | "preflight" | "downloading" | "creating" | "booting" | "waiting_ip"
  | "waiting_ha" | "onboarding" | "ready" | "error"

export interface HAServer {
  status: ServerStatus
  progress: number
  vm_id: string | null
  ip: string | null
  haos_version: string | null
  ha_version: string | null
  error_code: string | null
  error_params: Record<string, unknown> | null
  want_running: number
  url?: string
  has_token: boolean
  has_password: boolean
  detail: { activate?: boolean; activated?: boolean } | null
}

export interface PreflightCheck {
  id: string
  ok: boolean
  required: boolean
  detail: string
  hint: string
}

export interface Preflight { ok: boolean; checks: PreflightCheck[] }

export const serverApi = {
  get: (): Promise<{ server: HAServer | null; busy: boolean }> =>
    api.get(`${BASE}/server`),
  preflight: (): Promise<Preflight> => api.get(`${BASE}/server/preflight`),
  setup: (activate: boolean): Promise<{ server: HAServer }> =>
    api.post(`${BASE}/server/setup`, { activate }),
  power: (action: "start" | "stop" | "restart"): Promise<{ server: HAServer }> =>
    api.post(`${BASE}/server/power`, { action }),
  activate: (): Promise<{ server: HAServer }> => api.post(`${BASE}/server/activate`, {}),
  remove: (): Promise<void> => api.delete<void>(`${BASE}/server`),
  credentials: (): Promise<{ username: string; password: string }> =>
    api.get(`${BASE}/server/credentials`),
}

export const haApi = {
  test: (): Promise<HATestResult> => api.get<HATestResult>(`${BASE}/test`),

  states: (): Promise<HAState[]> => api.get<HAState[]>(`${BASE}/states`),

  state: (entityId: string): Promise<HAState> =>
    api.get<HAState>(`${BASE}/states/${entityId}`),

  callService: (
    domain: string,
    service: string,
    entity_id = "",
    data: Record<string, unknown> = {},
  ): Promise<{ changed: HAState[] }> =>
    api.post<{ changed: HAState[] }>(`${BASE}/service`, { domain, service, entity_id, data }),

  favorites: (): Promise<HAFavorite[]> => api.get<HAFavorite[]>(`${BASE}/favorites`),

  addFavorite: (entity_id: string): Promise<HAFavorite> =>
    api.post<HAFavorite>(`${BASE}/favorites`, { entity_id }),

  removeFavorite: (entity_id: string): Promise<{ removed: boolean }> =>
    api.delete<{ removed: boolean }>(`${BASE}/favorites/${entity_id}`),
}
