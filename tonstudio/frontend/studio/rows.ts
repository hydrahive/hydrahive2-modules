// Zeilen der Spurliste, gleich für Liste und Zeitachse: je Gruppe eine Kopfzeile, darunter ihre Spuren, wenn sie offen ist.
import type { Song, Track, TrackGroup } from "../types"

export type Row =
  | { kind: "track"; track: Track; index: number }
  /** `index`: Platz ihrer ersten Spur im Song */
  | { kind: "group"; group: TrackGroup; index: number; tracks: Track[]; folded: boolean }

export function rowsOf({ tracks, groups }: Pick<Song, "tracks" | "groups">, folded: ReadonlySet<string>): Row[] {
  const byId = new Map(groups?.map((g) => [g.id, g]))
  const rows: Row[] = []
  let closed = false
  tracks.forEach((track, index) => {
    const group = track.group === undefined ? undefined : byId.get(track.group)
    if (!group) closed = false
    else if (tracks[index - 1]?.group !== group.id) {
      closed = folded.has(group.id)
      rows.push({ kind: "group", group, index, tracks: tracks.filter((t) => t.group === group.id), folded: closed })
    }
    if (!closed) rows.push({ kind: "track", track, index })
  })
  return rows
}

/** Kennung einer Zeile zum Ziehen und für den Fokus */
export const groupItem = (id: string) => `group ${id}`
export const itemOf = (row: Row) => (row.kind === "track" ? row.track.id : groupItem(row.group.id))
const groupOf = (row: Row | undefined) => (row?.kind === "group" ? row.group.id : row?.track.group)

export interface Target {
  /** Vor dieser Spur im Song, ihre Anzahl heißt ganz unten */
  index: number
  /** Gruppe, in der eine Spur hier landet */
  group: string | undefined
}

/**
 * Was die Lücke `gap` zwischen den Zeilen bedeutet. Am Ende einer Gruppe entscheidet der Zeiger: Liegt er noch auf der
 * Zeile davor (`over`), gehört die Lücke zur Gruppe, sonst liegt sie dahinter.
 */
export function targetAt(rows: readonly Row[], gap: number, over: boolean, count: number): Target {
  const next = rows[gap] as Row | undefined
  return { index: next?.index ?? count, group: over ? groupOf(rows[gap - 1]) : next?.kind === "track" ? next.track.group : undefined }
}
