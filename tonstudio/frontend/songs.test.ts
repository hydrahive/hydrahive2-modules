// Umbenennen und Speichern schicken den ganzen Song zurück: Noten, Patterns und Blöcke dürfen dabei nicht verloren gehen.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeEach, describe, expect, it, vi } from "vitest"

const { get, put, post } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }))
vi.mock("@/shared/api-client", () => ({ api: { get, put, post } }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ token: "" }) } }))

import { tonstudioApi } from "./api"
import type { Song } from "./types"

const song: Song = {
  format: "hydrahive.song", format_version: 2, id: "a".repeat(32), version: 4, ppq: 480,
  title: "Alt", bpm: 104, key: null, time_signature: "4/4",
  tempo_map: [{ tick: 0, bpm: 104 }, { tick: 7680, bpm: 96.5 }],
  signature_map: [{ tick: 0, num: 4, den: 4 }],
  chords: [{ tick: 0, name: "Em" }],
  sections: [{ id: "s1", name: "Refrain", kind: "chorus", tick_start: 0, tick_end: 1920, lyrics_section: null }],
  patterns: {
    p1: {
      name: "Beat A", kind: "drums", length: 1920, grid: { steps: 16, swing: 0.25 },
      notes: [[0, 120, 36, 110], [480, 120, 38, 100, { p: 0.5, r: 3, s: -10 }]],
      events: [[0, "cc", 64, 127], [0, "bend", 8192], [0, "program", 48], [5, "pressure", 90]],
    },
  },
  tracks: [
    {
      id: "t1", kind: "midi", name: "Drums", role: "drums", color: "#69d7ff", gain_db: 0, pan: 0, mute: false, solo: false,
      instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" },
      transpose: 0, velocity_offset: 0, delay_ms: 0,
      parts: [{ id: "b1", pattern_id: "p1", tick_start: 0, length: 7680, offset: 0, mute: false }],
      inserts: [], sends: {}, automation: [],
    },
    {
      id: "t9", kind: "audio", name: "Gesang", role: "vocals", color: null, gain_db: 0, pan: 0, mute: false, solo: false,
      clips: [{ id: "c1", source_rel: "tonstudio/clips/a.mp3", t_start: 0, src_start: 0, src_end: 30, gain_db: 0, fade_in: 0, fade_out: 0 }],
      inserts: [], sends: {}, automation: [],
    },
  ],
  master: { gain_db: 0, loudness_lufs: -14 },
  lyrics: { ref: null }, score: { ref: null },
  created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-02T00:00:00Z",
}

beforeEach(() => {
  vi.clearAllMocks()
  get.mockResolvedValue(structuredClone(song))
  put.mockImplementation(async (_url: string, body: unknown) => body)
})

describe("Songs umbenennen", () => {
  it("schickt den geladenen Song vollständig zurück, nur mit neuem Titel und erwarteter Version", async () => {
    await tonstudioApi.renameSong("projekt-1", song.id, "Neu")
    const url = `/modules/tonstudio/projects/projekt-1/songs/${song.id}`
    expect(get).toHaveBeenCalledWith(url)
    expect(put).toHaveBeenCalledExactlyOnceWith(url, { ...song, title: "Neu", expected_version: 4 })
  })

  it("die Song-Liste benennt über genau diesen Weg um", () => {
    const src = readFileSync(join(__dirname, "SongList.tsx"), "utf8")
    expect(src).toContain("tonstudioApi.renameSong(projectId, id, next)")
    expect(src).not.toContain("saveSong")
  })
})

describe("Versionen", () => {
  it("listet, benennt und holt zurück über die Versions-Routen", async () => {
    const url = `/modules/tonstudio/projects/projekt-1/songs/${song.id}/versions`
    await tonstudioApi.versions("projekt-1", song.id)
    await tonstudioApi.labelVersion("projekt-1", song.id, 2, "Roh")
    await tonstudioApi.restoreVersion("projekt-1", song, 2)
    expect(get).toHaveBeenCalledWith(url)
    expect(post).toHaveBeenNthCalledWith(1, `${url}/2/label`, { name: "Roh" })
    expect(post).toHaveBeenNthCalledWith(2, `${url}/2/restore`, { expected_version: 4 })
  })
})
