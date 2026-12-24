// Hall und Echo: ein Rückweg für alle Kanalzüge, der in die Summe führt. Beide entstehen erst, wenn jemand sie benutzt.
import { tempoAt, tempoClock } from "../core/time"
import { returnOf, SENDS, type Returns as Settings, type SendName } from "../edit/effectModel"
import type { Song } from "../types"
import { Echo, echoSeconds, echoTail } from "./echo"
import { Reverb } from "./reverb"

export const quarterAt = (map: Song["tempo_map"], tick: number): number => 60 / tempoAt(map, tick)

export class Returns {
  private readonly ctx: BaseAudioContext
  private readonly output: AudioNode
  private settings: Settings | undefined
  private quarter: number
  private reverb: Reverb | null = null
  private echo: Echo | null = null
  /** Hier hängen die Kanalzüge. Die Eingänge bleiben, auch wenn Hall und Echo neu entstehen. */
  private readonly inputs = new Map<SendName, GainNode>()

  constructor(ctx: BaseAudioContext, output: AudioNode, settings: Settings | undefined, quarter = 0.5) {
    this.ctx = ctx
    this.output = output
    this.settings = settings
    this.quarter = quarter
  }

  set(settings: Settings | undefined): void {
    if (settings === this.settings) return
    this.settings = settings
    this.reverb?.set(returnOf(settings, "reverb"))
    this.echo?.set(returnOf(settings, "echo"))
  }

  input(name: SendName): AudioNode {
    let input = this.inputs.get(name)
    if (!input) {
      this.inputs.set(name, input = new GainNode(this.ctx))
      this.start(name, input)
    }
    return input
  }

  private start(name: SendName, input: GainNode): void {
    if (name === "reverb") input.connect((this.reverb = new Reverb(this.ctx, this.output, returnOf(this.settings, "reverb"))).input)
    else input.connect((this.echo = new Echo(this.ctx, this.output, returnOf(this.settings, "echo"), this.quarter)).input)
  }

  /** Alles, was noch nachklingt, ist sofort weg. */
  hush(): void {
    this.reverb?.dispose()
    this.echo?.dispose()
    for (const [name, input] of this.inputs) {
      input.disconnect()
      this.start(name, input)
    }
  }

  tempo(quarter: number, at?: number): void {
    this.quarter = quarter
    this.echo?.tempo(quarter, at)
  }

  dispose(): void {
    this.reverb?.dispose()
    this.echo?.dispose()
    this.reverb = this.echo = null
    for (const input of this.inputs.values()) input.disconnect()
    this.inputs.clear()
  }
}

const STEP_S = 0.1
/** Fürs Rendern: jeder Tempowechsel von `from` an, Rampen in kleinen Schritten */
export function planTempo(returns: Pick<Returns, "tempo">, map: Song["tempo_map"], from: number, seconds: number): void {
  const clock = tempoClock(map)
  const times = new Set(map.map((p) => clock.toSeconds(p.tick) - from).filter((t) => t > 0 && t < seconds))
  if (map.some((p) => p.ramp)) for (let t = STEP_S; t < seconds; t += STEP_S) times.add(t)
  for (const t of [...times].sort((a, b) => a - b)) returns.tempo(quarterAt(map, Math.floor(clock.toTicks(from + t) + 1e-3)), t)
}

/** Sekunden, die Hall und Echo nach dem letzten Ton noch klingen, 0 ohne Anteile */
export function tailSeconds(song: Pick<Song, "tracks" | "groups" | "returns" | "tempo_map">): number {
  const uses = (name: SendName) => [...song.tracks, ...(song.groups ?? [])].some((x) => (x.sends?.[name] ?? 0) > 0
    || x.automation?.some((c) => c.on && c.param === `sends.${name}` && c.points.some((p) => p.value > 0)))
  const { length_s, predelay_ms } = returnOf(song.returns, "reverb"), { note, feedback } = returnOf(song.returns, "echo")
  const last = song.tempo_map[song.tempo_map.length - 1]
  const tails = { reverb: length_s + predelay_ms / 1000, echo: echoTail(feedback, echoSeconds(note, 60 / (last?.bpm ?? 120))) }
  return Math.max(0, ...SENDS.filter(uses).map((name) => tails[name]))
}
