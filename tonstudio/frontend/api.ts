import { api } from "@/shared/api-client"
import { useAuthStore } from "@/features/auth/useAuthStore"
import type { Rule } from "./edit/logicalRule"
import type { ExportFile, ExportOrder, GenerateResult, LibraryItem, LyricsVersion, MusicModel, MusicRequest, PackageOrder, ProduceJob, ProduceOrder, RecordingOrder, ScoreFile, Song, SongDraft, SongLyrics, SongSummary, SongVersion, Soundfont, SoundPreset } from "./types"

const BASE = "/modules/tonstudio"
const P = (pid: string) => `${BASE}/projects/${encodeURIComponent(pid)}`

export const tonstudioApi = {
  models: (): Promise<MusicModel[]> => api.get<MusicModel[]>(`${BASE}/models`),

  songs: (pid: string): Promise<SongSummary[]> => api.get<SongSummary[]>(`${P(pid)}/songs`),
  createSong: (pid: string, title: string): Promise<Song> => api.post<Song>(`${P(pid)}/songs`, { title }),
  importSong: (pid: string, song: SongDraft): Promise<Song> => api.post<Song>(`${P(pid)}/songs`, song),
  getSong: (pid: string, id: string): Promise<Song> => api.get<Song>(`${P(pid)}/songs/${id}`),
  saveSong: (pid: string, song: Song): Promise<Song> =>
    api.put<Song>(`${P(pid)}/songs/${song.id}`, { ...song, expected_version: song.version }),
  /** Lädt den ganzen Song und schickt ihn mit neuem Titel zurück, damit Noten, Patterns und Blöcke erhalten bleiben. */
  renameSong: async (pid: string, id: string, title: string): Promise<Song> =>
    tonstudioApi.saveSong(pid, { ...(await tonstudioApi.getSong(pid, id)), title }),
  versions: (pid: string, id: string): Promise<SongVersion[]> =>
    api.get<SongVersion[]>(`${P(pid)}/songs/${id}/versions`),
  labelVersion: (pid: string, id: string, version: number, name: string): Promise<{ ok: boolean }> =>
    api.post<{ ok: boolean }>(`${P(pid)}/songs/${id}/versions/${version}/label`, { name }),
  restoreVersion: (pid: string, song: Pick<Song, "id" | "version">, version: number): Promise<Song> =>
    // soundfonts_replaced: Spuren, deren Klangbank fehlt und die jetzt die mitgelieferte benutzen
    api.post<Song & { soundfonts_replaced?: string[] }>(`${P(pid)}/songs/${song.id}/versions/${version}/restore`, { expected_version: song.version }),
  trashSong: (pid: string, id: string): Promise<{ ok: boolean }> =>
    api.delete<{ ok: boolean }>(`${P(pid)}/songs/${id}`),
  trash: (pid: string): Promise<SongSummary[]> => api.get<SongSummary[]>(`${P(pid)}/trash`),
  restoreSong: (pid: string, id: string): Promise<{ ok: boolean }> =>
    api.post<{ ok: boolean }>(`${P(pid)}/trash/${id}/restore`, {}),

  library: (pid: string): Promise<LibraryItem[]> => api.get<LibraryItem[]>(`${P(pid)}/library`),
  upload: (pid: string, file: File): Promise<LibraryItem> => {
    const form = new FormData()
    form.append("file", file)
    return api.postForm<LibraryItem>(`${P(pid)}/library/upload`, form)
  },
  setLabel: (pid: string, source_rel: string, name: string): Promise<{ ok: boolean }> =>
    api.post<{ ok: boolean }>(`${P(pid)}/library/label`, { source_rel, name }),
  deleteClip: (pid: string, source_rel: string): Promise<{ ok: boolean }> =>
    api.post<{ ok: boolean }>(`${P(pid)}/library/delete`, { source_rel }),

  lyrics: (pid: string, songId: string): Promise<SongLyrics> => api.get<SongLyrics>(`${P(pid)}/songs/${songId}/lyrics`),
  /** `expected`: Version, auf der die Änderung aufbaut. Hat jemand anders gespeichert, antwortet der Server mit 409. */
  saveLyrics: (pid: string, songId: string, text: string, expected: number): Promise<SongLyrics> =>
    api.put<SongLyrics>(`${P(pid)}/songs/${songId}/lyrics`, { text, expected_version: expected }),
  /** Neueste zuerst */
  lyricsVersions: (pid: string, songId: string): Promise<LyricsVersion[]> => api.get<LyricsVersion[]>(`${P(pid)}/songs/${songId}/lyrics/versions`),
  lyricsVersion: (pid: string, songId: string, version: number): Promise<SongLyrics> => api.get<SongLyrics>(`${P(pid)}/songs/${songId}/lyrics/versions/${version}`),

  /** Eigene Regeln des Logical-Editors, ohne gespeicherte ist `version` 0. Hat sie jemand anders geändert, antwortet der Server mit 409. */
  getRules: (pid: string): Promise<{ version: number; rules: Rule[] }> => api.get<{ version: number; rules: Rule[] }>(`${P(pid)}/rules`),
  putRules: (pid: string, expected_version: number, rules: Rule[]): Promise<{ version: number; rules: Rule[] }> =>
    api.put<{ version: number; rules: Rule[] }>(`${P(pid)}/rules`, { expected_version, rules }),

  scores: (pid: string): Promise<ScoreFile[]> => api.get<ScoreFile[]>(`${P(pid)}/scores`),
  uploadScore: (pid: string, file: File): Promise<ScoreFile> => {
    const form = new FormData()
    form.append("file", file)
    return api.postForm<ScoreFile>(`${P(pid)}/scores`, form)
  },

  /** Klänge der mitgelieferten Klangbank („builtin“) oder einer eigenen */
  presets: (pid: string, id: string): Promise<SoundPreset[]> =>
    api.get<SoundPreset[]>(`${id === "builtin" ? BASE : P(pid)}/soundfonts/${encodeURIComponent(id)}/presets`),
  soundfonts: (pid: string): Promise<Soundfont[]> => api.get<Soundfont[]>(`${P(pid)}/soundfonts`),
  uploadSoundfont: (pid: string, file: File): Promise<Soundfont> => {
    const form = new FormData()
    form.append("file", file)
    return api.postForm<Soundfont>(`${P(pid)}/soundfonts`, form)
  },
  deleteSoundfont: (pid: string, id: string): Promise<{ ok: boolean }> =>
    api.delete<{ ok: boolean }>(`${P(pid)}/soundfonts/${id}`),

  generate: (pid: string, model: string, request: MusicRequest): Promise<GenerateResult> =>
    api.post<GenerateResult>(`${P(pid)}/generate`, { model, request }),

  produceTemplate: (pid: string, file: File): Promise<{ source_rel: string; duration: number }> => {
    const form = new FormData()
    form.append("file", file)
    return api.postForm<{ source_rel: string; duration: number }>(`${P(pid)}/produce/template`, form)
  },
  produce: (pid: string, order: ProduceOrder): Promise<ProduceJob> => api.post<ProduceJob>(`${P(pid)}/produce`, order),
  produceJobs: (pid: string): Promise<ProduceJob[]> => api.get<ProduceJob[]>(`${P(pid)}/produce`),

  /** Mixdown: anlegen, Stücke der Reihe nach mit `putExportPart`, dann `finishExport` */
  createExport: (pid: string, order: ExportOrder): Promise<{ export_id: string; part_bytes: number }> =>
    api.post<{ export_id: string; part_bytes: number }>(`${P(pid)}/exports`, order),
  finishExport: (pid: string, id: string): Promise<ExportFile> => api.post<ExportFile>(`${P(pid)}/exports/${id}/finish`, {}),
  /** Export-Paket: anlegen, je Datei Stücke mit `putPackagePart`, dazu `putPackageScore`, dann `finishPackage`. Abbrechen: `deleteExport` */
  createPackage: (pid: string, order: PackageOrder): Promise<{ export_id: string; part_bytes: number; paths: string[] }> =>
    api.post<{ export_id: string; part_bytes: number; paths: string[] }>(`${P(pid)}/packages`, order),
  finishPackage: (pid: string, id: string): Promise<ExportFile> => api.post<ExportFile>(`${P(pid)}/packages/${id}/finish`, {}),
  /** Aufnahme vom Mikrofon: anlegen, Stücke der Reihe nach mit `putRecordingPart`, dann `finishRecording` (wiederholbar). Danach steht sie in der Bibliothek. */
  createRecording: (pid: string, order: RecordingOrder): Promise<{ recording_id: string; part_bytes: number }> =>
    api.post<{ recording_id: string; part_bytes: number }>(`${P(pid)}/recordings`, order),
  finishRecording: (pid: string, id: string): Promise<{ source_rel: string; name: string; duration: number }> =>
    api.post<{ source_rel: string; name: string; duration: number }>(`${P(pid)}/recordings/${id}/finish`, {}),
  /** Bricht eine angefangene Aufnahme ab. Fertige löscht `deleteClip`. */
  cancelRecording: (pid: string, id: string): Promise<unknown> => api.delete<unknown>(`${P(pid)}/recordings/${id}`),
  exports: (pid: string): Promise<ExportFile[]> => api.get<ExportFile[]>(`${P(pid)}/exports`),
  deleteExport: (pid: string, id: string): Promise<unknown> => api.delete<unknown>(`${P(pid)}/exports/${id}`),
}

const filePath = (pid: string, rel: string) => `/api${P(pid)}/file?rel=${encodeURIComponent(rel)}`

/** Lädt eine Audiodatei. Das Token steht im Kopf der Anfrage, in der Adresse landete es in Protokollen. */
export function fetchAudio(pid: string, rel: string, init: RequestInit = {}): Promise<Response> {
  const token = useAuthStore.getState().token
  return fetch(filePath(pid, rel), { ...init, headers: token ? { Authorization: `Bearer ${token}` } : {} })
}

const putRaw = (path: string, data: BodyInit, signal?: AbortSignal): Promise<Response> => {
  const token = useAuthStore.getState().token
  return fetch(`/api${path}`, { method: "PUT", body: data, signal, headers: { "Content-Type": "application/octet-stream", ...(token && { Authorization: `Bearer ${token}` }) } })
}
/** Ein Stück Klang (PCM, 24 Bit, stereo, ohne Kopf). Der Zugang des Kerns kennt nur JSON und Formulare. */
export const putExportPart = (pid: string, id: string, n: number, data: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<Response> =>
  putRaw(`${P(pid)}/exports/${id}/parts/${n}`, data, signal)
/** Dasselbe für die Datei `file` eines Pakets */
export const putPackagePart = (pid: string, id: string, file: number, n: number, data: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<Response> =>
  putRaw(`${P(pid)}/packages/${id}/files/${file}/parts/${n}`, data, signal)
/** Ein Stück einer Aufnahme (PCM, 24 Bit, ohne Kopf, bei zwei Kanälen verschachtelt) */
export const putRecordingPart = (pid: string, id: string, n: number, data: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<Response> =>
  putRaw(`${P(pid)}/recordings/${id}/parts/${n}`, data, signal)
/** Der Song als MIDI-Datei für das Paket */
export const putPackageScore = (pid: string, id: string, midi: ArrayBuffer, signal?: AbortSignal): Promise<Response> => putRaw(`${P(pid)}/packages/${id}/score`, midi, signal)

/** Adresse zum Herunterladen, wie `audioUrl` mit Token */
export function exportUrl(pid: string, id: string): string {
  const token = useAuthStore.getState().token
  return `/api${P(pid)}/exports/${id}/file${token ? `?token=${encodeURIComponent(token)}` : ""}`
}

/** URL für <audio>, das keinen Kopf mitschicken kann: Token als Query (der Kern erlaubt das für Modul-Router). */
export function audioUrl(pid: string, rel: string): string {
  const token = useAuthStore.getState().token
  const t = token ? `&token=${encodeURIComponent(token)}` : ""
  return `${filePath(pid, rel)}${t}`
}

export function fmtDuration(s: number | null | undefined): string {
  if (!s || s <= 0) return "–"
  const m = Math.floor(s / 60)
  return `${m}:${String(Math.round(s % 60)).padStart(2, "0")}`
}
