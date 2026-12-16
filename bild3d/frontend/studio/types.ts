/** Typen der Studio-Oberfläche (G1) – so, wie die Routen sie liefern (`printprep_routes.py`, `printer/routes.py`). */

export type PrepState = "queued" | "running" | "done" | "failed" | "cancelled"

export interface PrepReport {
  watertight?: boolean
  non_manifold_edges?: number
  volume_cm3?: number
  size_mm?: [number, number, number]
  figure_height_mm?: number
  triangles?: number
  fits_h3c?: boolean
  base_mm?: number
  base_done?: boolean
  hollow_mm?: number
  hollow_done?: boolean
  warnings?: string[]
}

export interface PrepJob {
  job_id: string
  state: PrepState
  state_text: string
  model: string
  created_at: number
  started_at: number | null
  finished_at: number | null
  params?: { height_mm?: number; voxel_mm?: number; base_mm?: number; hollow_mm?: number }
  error?: { code: string; text: string }
  report?: PrepReport
}

export interface PrepParams {
  height_mm: number
  voxel_mm: number
  base_mm: number
  hollow_mm: number
}

/** Ein AMS-Slot, wie `printer/summary.py` ihn liefert. */
export interface PrinterTray {
  unit: string
  slot: number
  empty: boolean
  material: string | null
  name: string | null
  color: string | null
  remain: number | null
  active: boolean
}

/** Ein Hotend-Platz im Regal (D5), wie `printer/summary.py` ihn liefert. `nozzle` = Display-Nummer 1..9. */
export interface PrinterHotend {
  nozzle: number
  type: string | null
  flow: string
  loaded: boolean
  color: string | null
  source_slot: number | null
  wear: number | null
}

export interface PrinterNotice {
  code: string
  text: string | null
  severity?: string
}

export interface PrinterStatus {
  nozzle_temper?: number
  nozzle_target_temper?: number
  bed_temper?: number
  bed_target_temper?: number
  chamber_temper?: number
  chamber_target_temper?: number
  mc_percent?: number
  mc_remaining_time?: number
  gcode_state?: string
  gcode_file?: string
  subtask_name?: string
  layer_num?: number
  total_layer_num?: number
  /** Geschwindigkeitsstufe 1..4 (leise/normal/sport/turbo). */
  spd_lvl?: number
  plate?: { id: string; name: string | null }
  ams?: PrinterTray[]
  hms?: PrinterNotice[]
  print_error?: PrinterNotice | null
  lights?: Record<string, string>
  hotends?: PrinterHotend[]
  stage_id?: number | null
  stage?: string | null
}

export interface Printer {
  id: string
  name: string
  host: string
  serial: string
  model: string
  created_at: number
  last_seen_at: number | null
  has_access_code?: boolean
  status?: PrinterStatus | null
}

/** Reiter des Studios. `later` = sichtbar, aber noch ohne Inhalt (eigene Etappe). */
export type TabId = "models" | "create" | "prepare" | "colors" | "edit" | "printer"
