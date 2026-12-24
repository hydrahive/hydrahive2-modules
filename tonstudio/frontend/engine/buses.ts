// Mischweg hinter den Spuren: Spur → Gruppe → Summe → Ausgang, Hall und Echo führen in die Summe, hinter ihr steht der Limiter. Gleich für Wiedergabe und Render. Stumm und Solo einer Gruppe
// stecken schon in den Zügen ihrer Spuren (`audibleIds`), hier wirken nur Effekte, Lautstärke und Panorama.
import type { Effects, Returns as ReturnSettings, SendName } from "../edit/effectModel"
import type { Limiter } from "../edit/dynamicsModel"
import type { Song } from "../types"
import { MasterLimiter } from "./limiter"
import { Returns } from "./returns"
import { Strip, type StripSettings } from "./strip"

export interface MixSettings {
  groups: readonly { id: string; gainDb: number; pan: number; effects?: Effects; sends?: Record<string, number> }[]
  masterDb: number
  returns?: ReturnSettings
  /** Fehlt, wenn er aus ist */
  limiter?: Limiter
}
export const NEUTRAL: MixSettings = { groups: [], masterDb: 0 }

export const mixOf = ({ groups, master, returns }: Pick<Song, "groups" | "returns"> & { master?: Song["master"] }): MixSettings => ({
  groups: (groups ?? []).map((g) => ({ id: g.id, gainDb: g.gain_db ?? 0, pan: g.pan ?? 0, ...(g.effects && { effects: g.effects }), ...(g.sends && { sends: g.sends }) })),
  masterDb: master?.gain_db ?? 0, ...(returns && { returns }), ...(master?.limiter?.on && { limiter: master.limiter }),
})

/** So lange bleibt der Zug einer aufgelösten Gruppe stehen: Ihre Spuren blenden noch von ihm weg. */
const LINGER_MS = 200
const open = (gainDb: number, pan = 0, effects?: Effects): StripSettings => ({ gainDb, pan, audible: true, effects })

export class Buses {
  private readonly ctx: BaseAudioContext
  private readonly sum: Strip
  private readonly output: AudioNode
  private limiter: MasterLimiter | null
  private readonly returns: Returns
  /** Eingang von Hall oder Echo */
  readonly send = (name: SendName): AudioNode => this.returns.input(name)
  private readonly groups = new Map<string, Strip>()
  private faders = new Map<string, number>()
  private readonly leaving = new Map<{ dispose(): void }, ReturnType<typeof setTimeout>>()

  /** `quarter`: Dauer einer Viertelnote am Anfang, siehe `tempo` */
  constructor(ctx: BaseAudioContext, output: AudioNode, mix: MixSettings = NEUTRAL, quarter?: number) {
    this.ctx = ctx
    this.output = output
    this.limiter = mix.limiter ? new MasterLimiter(ctx, output, mix.limiter) : null
    this.sum = new Strip(ctx, this.limiter?.input ?? output, open(mix.masterDb))
    this.returns = new Returns(ctx, this.sum.input, mix.returns, quarter)
    this.set(mix)
  }

  /** Danach alle Spuren neu zuordnen (`Strip.route`), sonst hingen sie noch an einer aufgelösten Gruppe. */
  set({ groups, masterDb, returns, limiter }: MixSettings): void {
    this.sum.set(open(masterDb))
    this.limit(limiter)
    this.returns.set(returns)
    this.faders = new Map(groups.map((g) => [g.id, g.gainDb]))
    const ids = new Set(groups.map((g) => g.id))
    for (const [id, strip] of this.groups) {
      if (ids.has(id)) continue
      this.groups.delete(id)
      this.leave(strip)
    }
    for (const { id, gainDb, pan, effects, sends } of groups) {
      const old = this.groups.get(id)
      const strip = old ?? new Strip(this.ctx, this.sum.input, open(gainDb, pan, effects))
      this.groups.set(id, strip)
      old?.set(open(gainDb, pan, effects))
      strip.send(sends, this.send, !old)
    }
  }

  /** Baut etwas ab, sobald nichts mehr hindurchgeht. */
  private leave(old: { dispose(): void }): void {
    this.leaving.set(old, setTimeout(() => { this.leaving.delete(old); old.dispose() }, LINGER_MS))
  }

  private limit(settings: Limiter | undefined): void {
    if (settings && this.limiter) return this.limiter.set(settings)
    if (!settings && !this.limiter) return
    if (this.limiter) this.leave(this.limiter)
    this.limiter = settings ? new MasterLimiter(this.ctx, this.output, settings) : null
    this.sum.route(this.limiter?.input ?? this.output)
  }

  /** So viel macht der Limiter gerade leiser, in dB: 0 oder negativ */
  get reduction(): number {
    return this.limiter?.reduction ?? 0
  }

  /** Fader der Gruppe in dB. Leiser gezogen, nimmt sie auch Hall und Echo ihrer Spuren mit. */
  gainDb(group?: string): number {
    return (group === undefined ? undefined : this.faders.get(group)) ?? 0
  }

  /** Kanalzug einer Gruppe, ohne Angabe der Summe */
  strip(group?: string): Strip | null {
    return group === undefined ? this.sum : this.groups.get(group) ?? null
  }

  /** Wohin eine Spur geht: in ihre Gruppe, ohne oder mit unbekannter in die Summe */
  input(group?: string): AudioNode {
    return (group === undefined ? undefined : this.groups.get(group)?.input) ?? this.sum.input
  }

  /** Absenkung einer Gruppe durch ihre Seitenkette */
  duck(group: string): AudioParam | null {
    return this.groups.get(group)?.duck ?? null
  }

  /** Spitzenpegel einer Gruppe, ohne Angabe der Summe: was hinausgeht, also hinter dem Limiter */
  level(group?: string): number {
    return group === undefined ? (this.limiter ?? this.sum).peak() : this.groups.get(group)?.peak() ?? 0
  }

  /** Dauer einer Viertelnote, danach richtet sich das Echo */
  tempo(quarter: number, at?: number): void {
    this.returns.tempo(quarter, at)
  }

  /** Hall und Echo sofort still */
  hush(): void {
    this.returns.hush()
  }

  dispose(): void {
    this.returns.dispose()
    for (const timer of this.leaving.values()) clearTimeout(timer)
    for (const part of [...this.leaving.keys(), ...this.groups.values(), this.sum]) part.dispose()
    this.limiter?.dispose()
    this.leaving.clear()
    this.groups.clear()
  }
}
