// Audiospuren: eigener Kanalzug je Spur vor der Summe des Motors, der sie nicht kennt. Die Clips spielt derselbe Spieler
// wie eingefrorene Spuren. Ein Clip, dessen Datei noch lädt oder fehlt, bleibt still.
import type { AudioTrack, Song } from "../types"
import type { FrozenSound } from "./freeze"
import { audibleIds, dbToGain, Strip } from "./strip"

const audioTracks = (song: Song) => song.tracks.filter((t): t is AudioTrack => t.kind === "audio")

export class ClipTracks {
  private readonly strips = new Map<string, Strip>()
  private readonly made = new Map<string, FrozenSound>()
  private readonly ctx: BaseAudioContext
  private readonly output: () => AudioNode

  constructor(ctx: BaseAudioContext, output: () => AudioNode) {
    this.ctx = ctx
    this.output = output
  }

  /** Stellt die Kanalzüge ein und liefert die Klänge. Gleiches Eingangsmaterial liefert dieselben Objekte, sonst setzte die Wiedergabe neu an. */
  read(song: Song, buffer: (source: string) => AudioBuffer | undefined): FrozenSound[] {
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
      const settings = { gainDb: t.gain_db, pan: t.pan, audible: audible.has(t.id) }
      const strip = this.strips.get(t.id)
      if (strip) strip.set(settings)
      else this.strips.set(t.id, new Strip(this.ctx, this.output(), settings))
      const inputs = [t.clips, ...t.clips.map((c) => buffer(c.source_rel))]
      const old = this.made.get(t.id)
      if (old && old.inputs.length === inputs.length && old.inputs.every((v, i) => v === inputs[i])) return old
      const pieces = t.clips.flatMap((c) => {
        const sound = buffer(c.source_rel)
        const length = Math.min(c.src_end, sound?.duration ?? 0) - c.src_start
        return sound && length > 0 ? [{ at: c.t_start, buffer: sound, offset: c.src_start, length, gain: dbToGain(c.gain_db) }] : []
      })
      const next: FrozenSound = { trackId: t.id, inputs, delay: 0, pieces, bytes: 0 }
      this.made.set(t.id, next)
      return next
    })
  }

  input(trackId: string): AudioNode | null {
    return this.strips.get(trackId)?.input ?? null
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
