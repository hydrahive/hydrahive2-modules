// Verbindet Regler mit den Bausteinen im Klangweg. Die Umrechnung steht je Baustein nur einmal hier: Hand und
// Automations-Kurve gehen denselben Weg.
import type { AutomationParam } from "../edit/automationModel"
import type { Dial } from "./gain"

/** Regler eines Kanalzugs. `group.gain_db` ist der Fader seiner Gruppe, er wirkt auch auf die Anteile für Hall und Echo. */
export type ControlKey = AutomationParam | "group.gain_db"
export type Read<K extends string = ControlKey> = (key: K) => number

export interface Control<K extends string = ControlKey> {
  dial: Dial
  /** Regler, von denen er abhängt */
  keys: readonly K[]
  value(read: Read<K>): number
}
