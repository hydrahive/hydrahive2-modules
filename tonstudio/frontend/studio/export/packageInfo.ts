// Was neben dem Klang im Export-Paket steht: Eckdaten, Abschnitte, Liedtext und die Liste der Dateien. Reine Funktionen.
import { tempoAt, tempoClock } from "../../core/time"
import type { StemPlan } from "../../engine/stemPlan"
import type { PackageFile, PackageOrder, Song } from "../../types"
import type { ExportRange } from "./range"

const micro = (seconds: number) => Math.round(seconds * 1e6) / 1e6

/** Abschnitte in Sekunden ab Anfang der Dateien. Was außerhalb liegt, fehlt, was hineinragt, ist beschnitten. */
export function packageSections(song: Song, { from }: Pick<ExportRange, "from">, duration: number): PackageOrder["sections"] {
  const clock = tempoClock(song.tempo_map)
  return [...song.sections].sort((a, b) => a.tick_start - b.tick_start).flatMap(({ name, kind, tick_start, tick_end }) => {
    const [start, end] = [tick_start, tick_end].map((tick) => micro(Math.min(duration, Math.max(0, clock.toSeconds(tick) - from))))
    return end > start ? [{ name, kind, t_start: start, t_end: end }] : []
  })
}

/** So viele Zeichen Liedtext nimmt der Server an (`MAX_LYRICS` in export_orders.py). */
export const MAX_LYRICS = 100_000

/** Liedtext aus der eingelesenen MIDI-Datei. „/“ beginnt dort eine Zeile, „\\“ einen Absatz. Einen eigenen Liedtext hat ein Song noch nicht. */
export function packageLyrics(song: Song): string | null {
  const words = (song.score.texts ?? []).filter(([, kind]) => kind === "lyric").map(([, , text]) => text)
  return words.join("").replace(/\r\n?/g, "\n").replace(/\\/g, "\n\n").replace(/\//g, "\n").trim().slice(0, MAX_LYRICS) || null
}

/** Der Mix zuerst, dann die Einzelspuren in ihrer Reihenfolge */
export const packageFiles = (stems: readonly StemPlan[]): PackageFile[] =>
  [{ kind: "mix", name: "", track_ids: [] }, ...stems.map(({ kind, name, trackIds }) => ({ kind, name, track_ids: trackIds }))]

/** `loudness`: gemessen am Mix, wie er in die Datei kommt. Stille hat keine. */
export function packageInfo(song: Song, range: ExportRange, duration: number, loudness: number, stems: readonly StemPlan[]): Pick<PackageOrder, "song_id" | "song_version" | "bpm" | "key" | "loudness" | "sections" | "lyrics" | "files"> {
  const first = Math.round(tempoClock(song.tempo_map).toTicks(range.from))
  return {
    song_id: song.id, song_version: song.version, bpm: tempoAt(song.tempo_map, first), key: song.key,
    loudness: Number.isFinite(loudness) ? Math.round(loudness * 10) / 10 : null,
    sections: packageSections(song, range, duration), lyrics: packageLyrics(song), files: packageFiles(stems),
  }
}
