// Effektkette vor dem Fader eines Kanalzugs. Nur eingeschaltete Effekte haben Bausteine, ohne sie geht der Klang unverändert
// hindurch. Kommt einer dazu oder fällt weg, entsteht die Kette neu, und die alte blendet aus.
import { EFFECTS, type Effects } from "../edit/effectModel"
import type { Control, ControlKey } from "./controls"
import { fieldOf, UNITS, type Unit } from "./effectUnits"
import { FADED_MS, ramp } from "./gain"

interface Path {
  units: Partial<Record<(typeof EFFECTS)[number], Unit>>
  /** Anfang der Kette, ohne Effekte gleich `link` */
  first: AudioNode
  link: GainNode
}
const active = (effects: Effects | undefined) => EFFECTS.filter((name) => effects?.[name]?.on)
/** Woran man erkennt, dass die Bausteine andere sein müssen */
const shapeOf = (effects: Effects | undefined): string => active(effects).map((name) => (name === "filter" ? effects!.filter!.type : name)).join(" ")

export class EffectChain {
  readonly input: GainNode
  private readonly ctx: BaseAudioContext
  private readonly target: AudioNode
  private effects: Effects | undefined
  private path: Path
  private readonly fading = new Map<Path, ReturnType<typeof setTimeout>>()

  constructor(ctx: BaseAudioContext, target: AudioNode, effects: Effects | undefined) {
    this.ctx = ctx
    this.target = target
    this.effects = effects
    this.input = new GainNode(ctx)
    this.path = this.build(1)
  }

  set(effects: Effects | undefined): void {
    if (effects === this.effects) return
    const before = shapeOf(this.effects)
    this.effects = effects
    if (shapeOf(effects) === before) {
      for (const name of active(effects)) for (const c of this.path.units[name]!.controls) c.dial.to(c.value((field) => fieldOf(effects![name]!, field)))
      return
    }
    const old = this.path
    for (const unit of Object.values(old.units)) for (const { dial } of unit.controls) dial.retire()
    this.path = this.build(0)
    ramp(this.ctx, this.path.link.gain, 1)
    ramp(this.ctx, old.link.gain, 0)
    this.fading.set(old, setTimeout(() => { this.fading.delete(old); this.drop(old) }, FADED_MS))
  }

  /** Regler der eingeschalteten Effekte, benannt wie in der Automation. Kommt ein Effekt dazu, sind es andere. */
  controls(): Control[] {
    return active(this.effects).flatMap((name) => this.path.units[name]!.controls.map(({ dial, keys, value }): Control => ({
      dial, keys: keys.map((field) => `effects.${name}.${field}` as ControlKey), value: (read) => value((field) => read(`effects.${name}.${field}` as ControlKey)),
    })))
  }

  /** Stellung eines Reglers, `path` ohne „effects.“ davor */
  knob(path: string): number {
    return fieldOf(this.effects!, path)
  }

  private build(gain: number): Path {
    const link = new GainNode(this.ctx, { gain })
    const units: Path["units"] = {}
    let last: AudioNode = this.input
    let first: AudioNode | null = null
    for (const name of active(this.effects)) {
      const unit = UNITS[name](this.ctx, this.effects![name] as never)
      units[name] = unit
      last.connect(unit.input)
      first ??= unit.input
      last = unit.output
    }
    last.connect(link).connect(this.target)
    return { units, first: first ?? link, link }
  }

  private drop({ units, first, link }: Path): void {
    this.input.disconnect(first)
    for (const unit of Object.values(units)) {
      for (const node of unit.nodes) {
        if (node instanceof OscillatorNode) node.stop()
        node.disconnect()
      }
    }
    link.disconnect()
  }

  dispose(): void {
    for (const timer of this.fading.values()) clearTimeout(timer)
    for (const path of [...this.fading.keys(), this.path]) this.drop(path)
    this.fading.clear()
    this.input.disconnect()
  }
}
