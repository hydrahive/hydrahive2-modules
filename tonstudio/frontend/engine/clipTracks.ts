// Audiospuren: eigener Kanalzug je Spur vor Gruppe und Summe des Motors, der die Spuren selbst nicht kennt. Die Clips spielt derselbe Spieler
// wie eingefrorene Spuren, live und im Render. Ein Clip oder Loop, dessen Datei noch lädt oder fehlt, bleibt still.
import { tempoClock } from "../core/time"
import type { SendName } from "../edit/effectModel"
import { tempoOf } from "../edit/clipTime"
import type { Song } from "../types"
import type { FrozenSound } from "./freeze"
import { clipPieces, lanePieces, type LiveAudioTrack, type StretchedOf } from "./loopPieces"
import { audibleIds, Strip } from "./strip"

const audioTracks = (song: Song) => song.tracks.filter((t): t is LiveAudioTrack => t.kind === "audio")

export class ClipTracks {
  private readonly strips = new Map<string, Strip>()
  private readonly made = new Map<string, FrozenSound>()
  private readonly ctx: BaseAudioContext
  private readonly output: (group: string | undefined, trackId: string) => AudioNode
  private readonly send: (name: SendName, trackId: string) => AudioNode

  /** `output`: wohin eine Spur dieser Gruppe geht, `send`: Eingang von Hall oder Echo */
  constructor(ctx: BaseAudioContext, output: (group: string | undefined, trackId: string) => AudioNode, send: (name: SendName, trackId: string) => AudioNode) {
    this.ctx = ctx
    this.output = output
    this.send = send
  }

  /** Stellt die Kanalzüge ein und liefert die Klänge. Gleiches Eingangsmaterial liefert dieselben Objekte, sonst setzte die Wiedergabe neu an. */
  read(song: Song, buffer: (source: string) => AudioBuffer | undefined, stretched: StretchedOf = () => undefined): FrozenSound[] {
    const tracks = audioTracks(song)
    const audible = audibleIds(song.tracks, song.groups)
    const ids = new Set(tracks.map((t) => t.id))
    for (const [id, strip] of this.strips) {
      if (ids.has(id)) continue
      strip.dispose()
      this.strips.delete(id)
      this.made.delete(id)
    }
    return tracks.map((t) => {
      const settings = { gainDb: t.gain_db, pan: t.pan, audible: audible.has(t.id), effects: t.effects }
      const old = this.strips.get(t.id)
      const target = this.output(t.group, t.id)
      const strip = old ?? new Strip(this.ctx, target, settings)
      this.strips.set(t.id, strip)
      old?.set(settings)
      old?.route(target)
      strip.send(t.sends, (name) => this.send(name, t.id), !old, song.groups?.find((g) => g.id === t.group)?.gain_db ?? 0)
      const { lane } = t
      const loops = lane?.spans.flatMap((s) => (s.loop ? [s.loop] : [])) ?? []
      const inputs = [t.clips, lane, ...(lane ? [song.tempo_map, song.signature_map] : []), ...t.clips.map((c) => (tempoOf(c) === 1 ? buffer(c.source_rel) : stretched(c))), ...loops.map((c) => buffer(c.source_rel))]
      const made = this.made.get(t.id)
      if (made && made.inputs.length === inputs.length && made.inputs.every((v, i) => v === inputs[i])) return made
      const pieces = lane ? lanePieces(lane, song, tempoClock(song.tempo_map), t.clips, buffer, stretched) : clipPieces(t.clips, buffer, stretched)
      const next: FrozenSound = { trackId: t.id, inputs, delay: 0, pieces, bytes: 0 }
      this.made.set(t.id, next)
      return next
    })
  }

  input(trackId: string): AudioNode | null {
    return this.strips.get(trackId)?.input ?? null
  }

  strip(trackId: string): Strip | null {
    return this.strips.get(trackId) ?? null
  }

  duck(trackId: string): AudioParam | null {
    return this.strips.get(trackId)?.duck ?? null
  }

  tap(trackId: string): AudioNode | null {
    return this.strips.get(trackId)?.tap ?? null
  }

  level(trackId: string): number | undefined {
    return this.strips.get(trackId)?.peak()
  }

  dispose(): void {
    for (const strip of this.strips.values()) strip.dispose()
    this.strips.clear()
    this.made.clear()
  }
}
