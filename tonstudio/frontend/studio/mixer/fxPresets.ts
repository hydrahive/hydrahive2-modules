// Welche Voreinstellung oder Kette gerade eingestellt ist. Verglichen wird mit dem, was `edit/effects.ts` daraus macht.
import { SIDECHAIN_PRESETS, type SidechainPreset } from "../../edit/dynamics"
import type { Sidechain } from "../../edit/dynamicsModel"
import { effectOf, EFFECTS, returnOf, SENDS, type AllEffects, type AllReturns, type EffectName, type Effects, type SendName } from "../../edit/effectModel"
import { CHAINS, PRESETS, type ChainId } from "../../edit/effectPresets"
import { applyChain, applyPreset, applyReturnPreset, channelOf, type Channel } from "../../edit/effects"
import type { Song } from "../../types"

const PROBE: Channel = { kind: "track", id: "probe" }
const BLANK = { tracks: [{ id: PROBE.id, sends: {} }] } as unknown as Song

/** Inhalt als Text, gleich für jede Reihenfolge der Felder. `skip`: Felder, die nicht zählen */
const textOf = (value: object, skip: readonly string[]): string => JSON.stringify(value, (name, v: unknown) => {
  if (skip.includes(name)) return undefined
  return typeof v === "object" && v !== null ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v
})
const idsOf = <T extends object>(all: T) => Object.keys(all) as Extract<keyof T, string>[]

const known = new Map<string, string>()
const remember = (name: string, make: () => string): string => {
  let text = known.get(name)
  if (text === undefined) known.set(name, text = make())
  return text
}

/** Voreinstellungen eines Effekts in fester Reihenfolge */
export const presetIds = (name: EffectName | SendName): string[] => idsOf(PRESETS[name])
/** Eingestellte Voreinstellung, `""`: eigene Werte. Ob der Effekt an ist, zählt nicht. */
export function effectPreset<E extends EffectName>(name: E, value: AllEffects[E]): string {
  const now = textOf(value, ["on"])
  return presetIds(name).find((id) => now === remember(`${name} ${id}`, () => textOf(effectOf(channelOf(applyPreset(BLANK, PROBE, name, id as never), PROBE)!.effects, name), ["on"]))) ?? ""
}
/** Dasselbe für Hall und Echo des Songs. Der Pegel des Rückwegs zählt nicht. */
export function returnPreset<S extends SendName>(name: S, value: AllReturns[S]): string {
  const now = textOf(value, ["gain_db"])
  return presetIds(name).find((id) => now === remember(`${name} ${id}`, () => textOf(returnOf(applyReturnPreset(BLANK, name, id as never).returns, name), ["gain_db"]))) ?? ""
}

export const SIDECHAIN_PRESET_IDS = Object.keys(SIDECHAIN_PRESETS) as SidechainPreset[]
/** Dasselbe für die Seitenkette. Schalter, Auslöser und Tonhöhe zählen nicht. */
export const sidechainPreset = (value: Sidechain): SidechainPreset | "" =>
  SIDECHAIN_PRESET_IDS.find((id) => Object.entries(SIDECHAIN_PRESETS[id]).every(([field, x]) => value[field as keyof Sidechain] === x)) ?? ""

export const CHAIN_IDS = Object.keys(CHAINS) as ChainId[]
/** Kanalzug als Text: eingeschaltete Effekte und Anteile. Was aus ist, hört niemand. */
const stripText = (effects: Effects | undefined, sends: Record<string, number> | undefined): string =>
  textOf([...EFFECTS.map((name) => (effects?.[name]?.on ? effects[name] : 0)), ...SENDS.map((name) => sends?.[name] ?? 0)], [])
export function chainOf(effects: Effects | undefined, sends: Record<string, number> | undefined): ChainId | undefined {
  const now = stripText(effects, sends)
  return CHAIN_IDS.find((id) => now === remember(`chain ${id}`, () => {
    const made = channelOf(applyChain(BLANK, PROBE, id), PROBE)!
    return stripText(made.effects, made.sends)
  }))
}
/** So viele Effekte sind an. Die Seitenkette zählt mit, wenn sie einen Auslöser hat, sonst ruht sie. */
export const countOn = ({ effects, sidechain }: { effects?: Effects; sidechain?: Sidechain }): number => EFFECTS.filter((name) => effects?.[name]?.on).length + (sidechain?.on && sidechain.source !== null ? 1 : 0)
