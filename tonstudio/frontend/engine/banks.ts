// Mehrere Klangbänke in einer Synth-Instanz: Jede eigene Bank wird um einen festen Betrag verschoben (`bankOffset`),
// damit sie die mitgelieferte und andere eigene Bänke nicht verdeckt. Reine Funktionen, auch fürs Offline-Rendern.

export const BUILTIN = "builtin"

/** 16 Plätze, einer je Kanal. Zuerst die weit auseinanderliegenden: Eigene Bänke haben oft Varianten auf 1, 8 und 16. */
const OFFSETS = [20, 40, 60, 80, 100, 30, 50, 70, 90, 110, 25, 45, 65, 85, 105, 35]

/** Freier Versatz für eine neue Bank, `null` wenn alle Plätze belegt sind. */
export function freeOffset(id: string, used: Iterable<number>): number | null {
  if (id === BUILTIN) return 0
  const taken = new Set(used)
  return OFFSETS.find((o) => !taken.has(o)) ?? null
}

export interface Patch {
  msb: number
  lsb: number
  program: number
  drums: boolean
}

/** `bank` ist die Banknummer der SoundFont (0–127). Was darüber liegt, geht in den zweiten Bank-Regler (CC 32). */
export function patchOf(track: { bank: number; program: number; drums: boolean }, offset: number): Patch {
  return { msb: shiftBank(track.bank & 127, offset), lsb: (track.bank >> 7) & 127, program: track.program, drums: track.drums }
}

export function shiftBank(msb: number, offset: number): number {
  return Math.min(msb + offset, 127)
}
