// Mischweg hinter den Spuren: Spur → Gruppe → Summe → Ausgang, Hall und Echo führen in die Summe. Gleich für Wiedergabe und Render. Stumm und Solo einer Gruppe
// stecken schon in den Zügen ihrer Spuren (`audibleIds`), hier wirken nur Effekte, Lautstärke und Panorama.
import type { Effects, Returns as ReturnSettings, SendName } from "../edit/effectModel"
import type { Song } from "../types"
import { Returns } from "./returns"
import { dbToGain, Strip, type StripSettings } from "./strip"

export interface MixSettings {
  groups: readonly { id: string; gainDb: number; pan: number; effects?: Effects; sends?: Record<string, number> }[]
  masterDb: number
  returns?: ReturnSettings
}
export const NEUTRAL: MixSettings = { groups: [], masterDb: 0 }

export const mixOf = ({ groups, master, returns }: Pick<Song, "groups" | "returns"> & { master?: Song["master"] }): MixSettings => ({
  groups: (groups ?? []).map((g) => ({ id: g.id, gainDb: g.gain_db ?? 0, pan: g.pan ?? 0, ...(g.effects && { effects: g.effects }), ...(g.sends && { sends: g.sends }) })),
  masterDb: master?.gain_db ?? 0, ...(returns && { returns }),
})

/** So lange bleibt der Zug einer aufgelösten Gruppe stehen: Ihre Spuren blenden noch von ihm weg. */
const LINGER_MS = 200
const open = (gainDb: number, pan = 0, effects?: Effects): StripSettings => ({ gainDb, pan, audible: true, effects })

export class Buses {
  private readonly ctx: BaseAudioContext
  private readonly sum: Strip
  private readonly returns: Returns
  /** Eingang von Hall oder Echo */
  readonly send = (name: SendName): AudioNode => this.returns.input(name)
  private readonly groups = new Map<string, Strip>()
  private factors = new Map<string, number>()
  private readonly leaving = new Map<Strip, ReturnType<typeof setTimeout>>()

  /** `quarter`: Dauer einer Viertelnote am Anfang, siehe `tempo` */
  constructor(ctx: BaseAudioContext, output: AudioNode, mix: MixSettings = NEUTRAL, quarter?: number) {
    this.ctx = ctx
    this.sum = new Strip(ctx, output, open(mix.masterDb))
    this.returns = new Returns(ctx, this.sum.input, mix.returns, quarter)
    this.set(mix)
  }

  /** Danach alle Spuren neu zuordnen (`Strip.route`), sonst hingen sie noch an einer aufgelösten Gruppe. */
  set({ groups, masterDb, returns }: MixSettings): void {
    this.sum.set(open(masterDb))
    this.returns.set(returns)
    this.factors = new Map(groups.map((g) => [g.id, dbToGain(g.gainDb)]))
    const ids = new Set(groups.map((g) => g.id))
    for (const [id, strip] of this.groups) {
      if (ids.has(id)) continue
      this.groups.delete(id)
      this.leaving.set(strip, setTimeout(() => { this.leaving.delete(strip); strip.dispose() }, LINGER_MS))
    }
    for (const { id, gainDb, pan, effects, sends } of groups) {
      const old = this.groups.get(id)
      const strip = old ?? new Strip(this.ctx, this.sum.input, open(gainDb, pan, effects))
      this.groups.set(id, strip)
      old?.set(open(gainDb, pan, effects))
      strip.send(sends, this.send, !old)
    }
  }

  /** Lautstärke der Gruppe als Faktor. Leiser gezogen, nimmt sie auch Hall und Echo ihrer Spuren mit. */
  factor(group?: string): number {
    return (group === undefined ? undefined : this.factors.get(group)) ?? 1
  }

  /** Wohin eine Spur geht: in ihre Gruppe, ohne oder mit unbekannter in die Summe */
  input(group?: string): AudioNode {
    return (group === undefined ? undefined : this.groups.get(group)?.input) ?? this.sum.input
  }

  /** Absenkung einer Gruppe durch ihre Seitenkette */
  duck(group: string): AudioParam | null {
    return this.groups.get(group)?.duck ?? null
  }

  /** Spitzenpegel einer Gruppe, ohne Angabe der Summe */
  level(group?: string): number {
    return group === undefined ? this.sum.peak() : this.groups.get(group)?.peak() ?? 0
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
    for (const strip of [...this.leaving.keys(), ...this.groups.values(), this.sum]) strip.dispose()
    this.leaving.clear()
    this.groups.clear()
  }
}
