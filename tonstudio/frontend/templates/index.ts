// Verzeichnis der Song-Vorlagen. Hier stehen nur die Eckdaten zum Anzeigen. Noten und Umrechnung lädt erst `templateSong`, sonst
// läge alles im Start-Bundle. Ob die Eckdaten zu den Vorlagen passen, prüft templates.test.ts.
import type { SongDraft } from "../types"
import type { Template } from "./build"

export interface TemplateInfo {
  id: string
  bpm: number
  time_signature: string
  key: string
  bars: number
  tracks: number
}

export const TEMPLATES = [
  { id: "rock", bpm: 124, time_signature: "4/4", key: "E minor", bars: 24, tracks: 4 },
  { id: "synthwave", bpm: 100, time_signature: "4/4", key: "A minor", bars: 24, tracks: 5 },
  { id: "ballad", bpm: 72, time_signature: "4/4", key: "C major", bars: 24, tracks: 5 },
  { id: "house", bpm: 122, time_signature: "4/4", key: "G minor", bars: 24, tracks: 5 },
  { id: "hiphop", bpm: 90, time_signature: "4/4", key: "D minor", bars: 24, tracks: 5 },
  { id: "folk", bpm: 96, time_signature: "4/4", key: "G major", bars: 24, tracks: 5 },
] as const satisfies readonly TemplateInfo[]

export const EXAMPLE = { id: "example", bpm: 112, time_signature: "4/4", key: "D major", bars: 36, tracks: 7 } as const satisfies TemplateInfo

export type TemplateId = (typeof TEMPLATES)[number]["id"] | typeof EXAMPLE.id

const LOAD: Readonly<Record<TemplateId, () => Promise<Template>>> = {
  rock: () => import("./rock").then((m) => m.rock),
  synthwave: () => import("./synthwave").then((m) => m.synthwave),
  ballad: () => import("./ballad").then((m) => m.ballad),
  house: () => import("./house").then((m) => m.house),
  hiphop: () => import("./hiphop").then((m) => m.hiphop),
  folk: () => import("./folk").then((m) => m.folk),
  example: () => import("./example").then((m) => m.example),
}
export const loadTemplate = (id: TemplateId): Promise<Template> => LOAD[id]()

/** Der fertige Song zu einer Vorlage, für `tonstudioApi.importSong`. Den Titel gibt der Aufrufer in seiner Sprache mit. */
export async function templateSong(id: TemplateId, title: string): Promise<SongDraft> {
  const [template, { buildSong }] = await Promise.all([loadTemplate(id), import("./build")])
  return buildSong(template, title)
}
