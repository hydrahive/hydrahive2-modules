// Regler lernen: Welcher Regler eines Geräts was bewegt. Das merkt sich der Browser je Gerät.
import { create } from "zustand"
import { recall, remember } from "../memory"
import type { MidiDevice } from "./access"

/** Lautstärke oder Panorama der Spur, die zuhört, oder ein anderer Regler (CC) der Aufnahme */
export type KnobTarget = { kind: "gain" } | { kind: "pan" } | { kind: "cc"; controller: number }

export interface Knob {
  /** Name des Geräts, ohne Namen seine ID: IDs wechseln in manchen Browsern. Gleiche Geräte teilen sich die Belegung. */
  device: string
  channel: number
  controller: number
  target: KnobTarget
}

type Sender = Pick<MidiDevice, "id" | "name">
export const deviceKey = ({ id, name }: Sender): string => name || id

const within = (x: unknown, min: number, max: number) => Number.isInteger(x) && (x as number) >= min && (x as number) <= max
const isController = (x: unknown) => within(x, 0, 119)

function isKnob(value: unknown): value is Knob {
  const k = (value ?? {}) as Partial<Knob>
  const known = k.target?.kind === "gain" || k.target?.kind === "pan" || (k.target?.kind === "cc" && isController(k.target.controller))
  return typeof k.device === "string" && within(k.channel, 1, 16) && isController(k.controller) && known
}

/** Gemerkter Text → Belegung. Unlesbares entfällt. */
export function parseKnobs(text: string): Knob[] {
  try {
    const all: unknown = JSON.parse(text || "[]")
    return Array.isArray(all) ? all.filter(isKnob) : []
  } catch {
    return []
  }
}

interface LearnState {
  knobs: readonly Knob[]
  /** Der nächste bewegte Regler bekommt dieses Ziel. */
  learning: KnobTarget | null
}
export const useLearn = create<LearnState>()(() => ({ knobs: parseKnobs(recall("midi-learn")), learning: null }))

function keep(knobs: readonly Knob[]): void {
  useLearn.setState({ knobs })
  remember("midi-learn", JSON.stringify(knobs))
}

/** `null` bricht ab. */
export const learn = (target: KnobTarget | null): void => useLearn.setState({ learning: target })
export const forgetKnob = (knob: Knob): void => keep(useLearn.getState().knobs.filter((k) => k !== knob))

const sameTarget = (a: KnobTarget, b: KnobTarget) => a.kind === b.kind && (a.kind !== "cc" || b.kind !== "cc" || a.controller === b.controller)
const isAt = (k: Knob, device: string, channel: number, controller: number) => k.device === device && k.channel === channel && k.controller === controller

/** `true`: Der Regler ist damit gelernt. Je Gerät hat ein Regler ein Ziel und ein Ziel einen Regler. */
export function learnFrom(sender: Sender, channel: number, controller: number): boolean {
  const { knobs, learning } = useLearn.getState()
  if (!learning) return false
  const device = deviceKey(sender)
  const rest = knobs.filter((k) => !isAt(k, device, channel, controller) && !(k.device === device && sameTarget(k.target, learning)))
  keep([...rest, { device, channel, controller, target: learning }])
  learn(null)
  return true
}

/** Ziel eines Reglers, `undefined`: nicht belegt, er geht unverändert in die Aufnahme. */
export const targetOf = (sender: Sender, channel: number, controller: number): KnobTarget | undefined =>
  useLearn.getState().knobs.find((k) => isAt(k, deviceKey(sender), channel, controller))?.target
