// Eine Automations-Kurve am Regler: Der Verlauf aus `valueAt` wird in kurzen geraden Stücken vorausgeplant, in Wiedergabe
// und Render gleich. Wo der Wert springt, gleitet er in einem Stück hinüber, sonst knackte es.
import { indexAt, valueAt } from "../edit/automationLine"
import type { AutomationParam, AutomationPoint } from "../edit/automationModel"
import type { Song } from "../types"
import type { AutomationOwner } from "../edit/automation"
import type { Control, ControlKey } from "./controls"
import { RAMP_S } from "./gain"
import type { Strip } from "./strip"

/** Länge eines Stücks in Sekunden */
const STEP_S = 0.01
/** Ticks: Rundung beim Umrechnen der Zeit. So weit daneben zählt noch als vor oder nach einem Punkt. */
const EDGE = 1e-3
const SAME_TIME = 1e-4

/** Songstelle zu einer Uhrzeit */
export interface Place {
  tick: number
  /** Uhrzeit einer späteren Stelle im selben Abschnitt */
  timeOf(tick: number): number
  /** Ende des Abschnitts, etwa am Loop-Punkt */
  until: number
}
export type Locate = (time: number) => Place

type Curves = ReadonlyMap<ControlKey, readonly AutomationPoint[]>
/** Regler eines Kanalzugs, die Kurven bewegen */
export interface Curved {
  control: Control
  curves: Curves
  strip: Strip
}

/** Alles, was die eingeschalteten Kurven eines Songs bewegen, soweit es die Kanalzüge schon gibt */
export function curvedControls(song: Song, stripOf: (owner: AutomationOwner) => Strip | null): Curved[] {
  const groups = song.groups ?? []
  const owners = [
    ...song.tracks.map((x) => ({ owner: { kind: "track", id: x.id } as const, x, group: groups.find((g) => g.id === x.group) })),
    ...groups.map((x) => ({ owner: { kind: "group", id: x.id } as const, x, group: undefined })), { owner: { kind: "master" } as const, x: song.master, group: undefined },
  ]
  return owners.flatMap(({ owner, x, group }) => {
    const curves = new Map<ControlKey, readonly AutomationPoint[]>()
    for (const c of x?.automation ?? []) if (c.on) curves.set(c.param, c.points)
    const fader = group?.automation?.find((c) => c.on && c.param === "gain_db")
    if (fader) curves.set("group.gain_db", fader.points)
    const strip = curves.size > 0 ? stripOf(owner) : null
    return strip ? strip.controls(new Set(curves.keys())).map((control) => ({ control, curves, strip })) : []
  })
}

const paramOf = (key: ControlKey): AutomationParam => (key === "group.gain_db" ? "gain_db" : key)

export class CurveLane {
  /** Bis zu dieser Uhrzeit ist geplant, dort steht der Regler auf `value` */
  done = 0
  value = 0
  private control: Control
  /** Je Regler die Kurve oder seine Stellung */
  private inputs: (readonly AutomationPoint[] | number)[]
  /** Uhrzeit des letzten Eintrags am Regler */
  private event = -1
  /** `done` ist ein Punkt der Kurve oder ein Anfang: Von dort geht es ein ganzes Stück weiter. */
  private corner = true

  constructor(curved: Curved) {
    this.control = curved.control
    this.inputs = inputsOf(curved)
  }

  /** Neuer Stand, `true`: Der Verlauf ist ein anderer. */
  read(curved: Curved): boolean {
    const next = inputsOf(curved)
    const same = next.every((x, i) => x === this.inputs[i])
    this.control = curved.control
    this.inputs = next
    return !same
  }

  /** Übernimmt den Regler jetzt und steht zur Uhrzeit `at` richtig. `now`: Uhr des Kontexts, `ramp`: Sekunden für den Weg dorthin */
  take(locate: Locate, now: number, at: number, ramp = RAMP_S): void {
    const reach = Math.max(at, now + ramp)
    this.value = this.at(locate(reach).tick + EDGE)
    this.control.dial.take(this.value, ramp)
    this.done = reach
    this.event = now + ramp
    this.corner = true
  }

  /** Plant bis `to`, höchstens ein Stück darüber hinaus. */
  advance(to: number, locate: Locate): void {
    const { param } = this.control.dial
    while (this.done < to) {
      const turn = this.nextTurn(locate(this.done))
      const lands = !this.corner && turn > this.done + SAME_TIME && turn <= this.done + STEP_S
      const next = lands ? turn : this.done + STEP_S
      // Kurz vor dem Punkt gilt noch der alte Wert. Den neuen erreicht erst das nächste Stück.
      const value = lands ? this.at(locate(next - SAME_TIME / 10).tick) : this.at(locate(next).tick + EDGE)
      if (value !== this.value) {
        if (this.event !== this.done) param.setValueAtTime(this.value, this.done)
        param.linearRampToValueAtTime(value, next)
        this.event = next
      }
      this.value = value
      this.done = next
      this.corner = lands
    }
  }

  private at(tick: number): number {
    const { keys, value } = this.control
    return value((key) => {
      const input = this.inputs[keys.indexOf(key)]
      return typeof input === "number" ? input : valueAt(input, tick, paramOf(key))
    })
  }

  /** Uhrzeit des nächsten Punkts oder Loop-Sprungs */
  private nextTurn({ tick, timeOf, until }: Place): number {
    let turn = until
    for (const input of this.inputs) {
      const point = typeof input === "number" ? undefined : input[indexAt(input, tick + EDGE) + 1]
      if (point) turn = Math.min(turn, timeOf(point.tick))
    }
    return turn
  }
}
const inputsOf = ({ control, curves, strip }: Curved) => control.keys.map((key) => curves.get(key) ?? strip.knob(key))
