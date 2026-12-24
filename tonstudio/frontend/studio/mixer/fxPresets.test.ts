import { describe, expect, it } from "vitest"
import { effectOf, EFFECTS, returnOf, SENDS } from "../../edit/effectModel"
import { applyChain, applyPreset, applyReturnPreset, channelOf, setEffect, setReturn, setSend, switchEffect, type Channel } from "../../edit/effects"
import type { Song } from "../../types"
import { applySidechainPreset, setSidechain, sidechainOf } from "../../edit/dynamics"
import { CHAIN_IDS, chainOf, countOn, effectPreset, presetIds, returnPreset, SIDECHAIN_PRESET_IDS, sidechainPreset } from "./fxPresets"

const song = { tracks: [{ id: "t1", sends: {} }, { id: "t2", sends: {} }], groups: [{ id: "g1" }] } as unknown as Song
const T: Channel = { kind: "track", id: "t1" }, G: Channel = { kind: "group", id: "g1" }
const effects = (s: Song, c = T) => channelOf(s, c)?.effects

describe("Eingestellte Voreinstellung erkennen", () => {
  it("jede Voreinstellung jedes Effekts, auch ausgeschaltet; ein anderer Wert heißt eigene Einstellung", () => {
    for (const name of EFFECTS) {
      for (const id of presetIds(name)) {
        const set = applyPreset(song, T, name, id as never)
        expect(effectPreset(name, effectOf(effects(set), name))).toBe(id)
        expect(effectPreset(name, effectOf(effects(switchEffect(set, T, name, false)), name))).toBe(id)
      }
      expect(effectPreset(name, effectOf(undefined, name))).toBe("")
    }
    const turned = setEffect(applyPreset(song, T, "filter", "warm"), T, "filter", { freq: 3400 })
    expect(effectPreset("filter", effectOf(effects(turned), "filter"))).toBe("")
  })
  it("Hall und Echo: Der Pegel des Rückwegs zählt nicht", () => {
    for (const name of SENDS) for (const id of presetIds(name)) {
      const set = setReturn(applyReturnPreset(song, name, id as never), name, { gain_db: -9 })
      expect(returnPreset(name, returnOf(set.returns, name))).toBe(id)
    }
  })
  it("Seitenkette: jede Voreinstellung, mit und ohne Auslöser; an zählt sie am FX-Knopf mit, eine fertige Kette lässt sie stehen", () => {
    for (const id of SIDECHAIN_PRESET_IDS) for (const c of [T, G]) {
      const set = applySidechainPreset(song, c, id)
      expect(sidechainPreset(sidechainOf(setSidechain(set, G, { source: "t1" }), c))).toBe(id)
      expect(sidechainPreset(sidechainOf(setSidechain(set, c, { amount_db: 7 }), c))).toBe("")
      const live = setSidechain(set, c, { source: "t2" })
      expect([live, set, setSidechain(live, c, { on: false }), applyChain(live, c, "drums")].map((s) => countOn(channelOf(s, c)!))).toEqual([1, 0, 0, 3])          // ohne Auslöser ruht sie
    }
  })
  it("Ketten an Spur und Gruppe; ein anderer Anteil oder ein weiterer Effekt passt nicht mehr", () => {
    for (const id of CHAIN_IDS) for (const c of [T, G]) {
      const strip = channelOf(applyChain(song, c, id), c)!
      expect(chainOf(strip.effects, strip.sends)).toBe(id)
    }
    const drums = applyChain(song, T, "drums")
    expect(countOn(channelOf(drums, T)!)).toBe(2)
    for (const s of [setSend(drums, T, "echo", 0.3), switchEffect(drums, T, "chorus", true), switchEffect(drums, T, "eq", false)]) {
      expect(chainOf(effects(s), channelOf(s, T)!.sends)).toBeUndefined()
    }
    expect([chainOf(undefined, {}), countOn({})]).toEqual([undefined, 0])
  })
})
