// Welche Einzelspuren es von einem Song gibt. Zusammen ergeben sie den Mix ohne Summe (Regler, Kurve, Limiter). Reine Funktionen.
//
// Was sich trennen lässt und was nicht:
// - Filter, EQ, Chorus, Regler, Kurven und Seitenkette einer Gruppe behandeln jede Spur für sich gleich, egal was sonst noch klingt.
//   Jede Spur geht deshalb allein durch eine eigene Kopie ihrer Gruppe.
// - Kompressor und Verzerrung einer Gruppe hängen am Zusammenklang. Hat die Gruppe so einen Effekt und mehr als eine hörbare
//   Spur, kommt sie als eine Datei heraus. Einzeln bearbeitet ergäbe die Summe etwas anderes als den Mix.
// - Hall und Echo sind ebenso trennbar. Jede Datei enthält ihren eigenen Anteil: Wer den Gesang weglässt, hört auch seinen Hall
//   nicht mehr. Eigene Dateien „Hall“ und „Echo“ enthielten ihn weiter, und dafür müssten alle Spuren ein zweites Mal rechnen.
// - Auslöser einer Seitenkette rechnen mit, sind aber nur in ihrer eigenen Datei zu hören, stumme gar nicht.
// - Stumm und Solo gelten wie im Mix: Was dort nicht klingt, hat keine Datei.
import type { Song, TrackGroup } from "../types"
import { audibleIds } from "./strip"

export interface StemPlan {
  /** `group`: eine Gruppe, die sich nicht trennen lässt */
  kind: "track" | "group"
  /** ID der Spur oder Gruppe */
  id: string
  name: string
  /** Hörbare Spuren darin */
  trackIds: string[]
  /** Gruppe, durch die der Klang geht */
  group?: TrackGroup
}

const inseparable = ({ effects }: TrackGroup): boolean => !!(effects?.compressor?.on || effects?.distortion?.on)

/** In der Reihenfolge der Spuren, eine Gruppe steht an der Stelle ihrer ersten hörbaren Spur. */
export function planStems(song: Pick<Song, "tracks" | "groups">): StemPlan[] {
  const audible = audibleIds(song.tracks, song.groups)
  const tracks = song.tracks.filter((t) => audible.has(t.id))
  const done = new Set<string>()
  return tracks.flatMap((track): StemPlan[] => {
    const group = song.groups?.find((g) => g.id === track.group)
    const members = group && inseparable(group) ? tracks.filter((t) => t.group === group.id) : []
    if (!group || members.length < 2) return [{ kind: "track", id: track.id, name: track.name, trackIds: [track.id], ...(group && { group }) }]
    if (done.has(group.id)) return []
    done.add(group.id)
    return [{ kind: "group", id: group.id, name: group.name, trackIds: members.map((t) => t.id), group }]
  })
}

/** Der Song ohne Regler, Kurve und Limiter der Summe */
export function withoutMaster(song: Song): Song {
  const { automation: _, limiter: __, ...master } = song.master
  return { ...song, master: { ...master, gain_db: 0 } }
}

/** Mehr Kanäle hat ein Render nicht: 32, also 16 mal Stereo. */
const MAX_AT_ONCE = 16
/** So viele Einzelspuren rechnet ein Durchgang. Alle zusammen brauchen höchstens die Hälfte von `limit` Bytes, eine geht immer. */
export const stemsAtOnce = (frames: number, limit: number): number => Math.min(MAX_AT_ONCE, Math.max(1, Math.floor(limit / 2 / (frames * 8))))
