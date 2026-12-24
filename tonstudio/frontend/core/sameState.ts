// Klingt eine Spur nach zwei Reglerständen gleich? `stateAt` nennt Bank, Programm und (N)RPN noch als Folge von Ereignissen,
// ein wiederholtes Pattern bringt sie mehrmals. Verglichen wird deshalb, was am Ende gilt, je Parameter mit seinem Wert.
import type { MidiEvent } from "../types"
import { CC_RESET } from "./chase"

interface Param {
  coarse?: number
  fine?: number
  /** Schrittweise Änderungen seit dem letzten festen Wert */
  steps: string
}

/** Regler, Klang und Parameter, wie sie nach allen Ereignissen stehen, unabhängig von ihrer Reihenfolge */
function outcome(state: readonly MidiEvent[]): string {
  const values = new Map<string, string>()
  const params = new Map<string, Param>()
  const bank = { 0: "", 32: "" }
  /** Gewählter Parameter: Art und beide Hälften */
  let picked = { kind: "", high: "", low: "" }
  const name = () => `${picked.kind}/${picked.high}/${picked.low}`
  for (const event of state) {
    if (event[1] !== "cc") {
      values.set(event[1], event[1] === "program" ? `${bank[0]}/${bank[32]}/${event[2]}` : `${event[2]}`)
      continue
    }
    const [, , cc, value] = event
    if (cc === 0 || cc === 32) bank[cc] = `${value}`
    else if (cc >= 98 && cc <= 101) {
      const kind = cc >= 100 ? "rpn" : "nrpn"
      picked = { ...(picked.kind === kind ? picked : { high: "", low: "" }), kind, [cc % 2 === 1 ? "high" : "low"]: `${value}` }
    } else if (cc === 6 || cc === 38 || cc === 96 || cc === 97) {
      const old = params.get(name()) ?? { steps: "" }
      params.set(name(), cc === 6 ? { ...old, coarse: value, steps: "" } : cc === 38 ? { ...old, fine: value } : { ...old, steps: `${old.steps} ${cc}` })
    } else {
      // Danach ist je nach Klangerzeuger kein Parameter mehr gewählt.
      if (cc === CC_RESET && picked.kind) picked = { ...picked, kind: `${picked.kind}!` }
      values.set(`cc${cc}`, `${value}`)
    }
  }
  return JSON.stringify([[...values].sort(), [...params].map(([key, p]) => [key, p.coarse, p.fine, p.steps].join()).sort(), bank, name()])
}

export const sameState = (a: readonly MidiEvent[], b: readonly MidiEvent[]): boolean => outcome(a) === outcome(b)
