// Effekte einstellen: Grenzen, Grundstellung, Voreinstellungen und Ketten.
import { describe, expect, it } from "vitest"
import { isSong } from "../studio/songCheck"
import { de, en } from "../texts"
import type { Song } from "../types"
import { DEFAULTS, EFFECTS, SENDS, type EffectName } from "./effectModel"
import { CHAINS, PRESETS, type ChainId } from "./effectPresets"
import { applyChain, applyPreset, applyReturnPreset, channelOf, resetEffect, resetReturn, setEffect, setReturn, setSend, switchEffect, type Channel } from "./effects"

const spur = (id: string) => ({ id, name: id, kind: "audio", role: "full", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], clips: [], group: "g" })
const lied = {
  format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: "T", ppq: 480, bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }],
  signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections: [], patterns: {}, tracks: [spur("a"), spur("b")],
  groups: [{ id: "g", name: "", color: null, mute: false, solo: false }], master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "",
} as unknown as Song
const A: Channel = { kind: "track", id: "a" }, G: Channel = { kind: "group", id: "g" }

describe.each([["Spur", A], ["Gruppe", G]] as const)("%s", (_, wo) => {
  it("einstellen, ein, aus und zurücksetzen; nur dieser Kanalzug ändert sich, am Ende ist der Song wie vorher", () => {
    const an = switchEffect(setEffect(lied, wo, "filter", { freq: 300.00049, q: 99 }), wo, "filter", true)
    expect(channelOf(an, wo)!.effects).toEqual({ filter: { on: true, type: "lowpass", freq: 300, q: 18 } })
    expect(channelOf(switchEffect(an, wo, "filter", false), wo)!.effects!.filter!.freq).toBe(300)
    expect([an.tracks[1] === lied.tracks[1], isSong(an), resetEffect(an, wo, "filter")]).toEqual([true, true, lied])
  })
  it("EQ je Band, Reihenfolge bleibt fest", () => {
    const n = setEffect(setEffect(lied, wo, "chorus", { on: true }), wo, "eq", { on: true, high: { gain_db: 5 } })
    expect([Object.keys(channelOf(n, wo)!.effects!), channelOf(n, wo)!.effects!.eq]).toEqual([["eq", "chorus"], { ...DEFAULTS.eq, on: true, high: { freq: 8000, gain_db: 5 } }])
  })
  it("Anteile", () => {
    const n = setSend(lied, wo, "reverb", 7)
    expect([channelOf(n, wo)!.sends, setSend(n, wo, "reverb", 0), isSong(n)]).toEqual([{ reverb: 1 }, lied, true])
  })
  it.each(Object.keys(CHAINS) as ChainId[])("Kette %s ersetzt alles, zweimal ist wie einmal", (kette) => {
    const n = applyChain(setEffect(lied, wo, "distortion", { on: true, drive_db: 33 }), wo, kette)
    expect([Object.keys(channelOf(n, wo)!.effects!), applyChain(n, wo, kette) === n, isSong(n)]).toEqual([EFFECTS.filter((e) => e in CHAINS[kette].effects), true, true])
  })
})
it("ohne Wirkung derselbe Song, Unbrauchbares zählt nicht", () => {
  for (const n of [setEffect(lied, A, "filter", { freq: NaN, type: "notch" as never }), switchEffect(lied, A, "eq", false), resetEffect(lied, A, "eq"), setSend(lied, A, "echo", NaN), setSend(lied, G, "echo", 0), setEffect(lied, { kind: "track", id: "x" }, "eq", { on: true }),
    setReturn(lied, "echo", { feedback: 0.35, note: "1/3" as never }), resetReturn(lied, "reverb"), applyPreset(lied, A, "filter", "toString" as never), applyChain(lied, A, "toString" as never), applyChain(lied, { kind: "group", id: "x" }, "bass")]) expect(n).toBe(lied)
})
it("Hall und Echo des Songs: Rückführung höchstens 0,95; eine Voreinstellung lässt den Rückweg-Pegel", () => {
  const n = setReturn(lied, "echo", { feedback: 5, gain_db: -6 })
  expect([n.returns, isSong(n)]).toEqual([{ echo: { note: "1/8", ping_pong: false, feedback: 0.95, damping_hz: 4000, gain_db: -6 } }, true])
  expect(applyReturnPreset(n, "echo", "dub").returns!.echo).toMatchObject({ note: "1/4d", feedback: 0.7, gain_db: -6 })
  expect(isSong({ ...lied, returns: { echo: { ...n.returns!.echo!, feedback: 0.96 } } })).toBe(false)
})
it("Voreinstellungen: mindestens drei je Effekt, alle in den Grenzen, Namen auf Deutsch und Englisch", () => {
  const namen = [...EFFECTS, ...SENDS]
  for (const name of namen) {
    const ids = Object.keys(PRESETS[name])
    expect(ids.length).toBeGreaterThanOrEqual(3)
    for (const id of ids) {
      const wert = (PRESETS[name] as Record<string, object>)[id]
      const n = (SENDS as readonly string[]).includes(name) ? applyReturnPreset(lied, name as "echo", id as "dub") : applyPreset(lied, A, name as EffectName, id as never)
      expect(n.returns?.[name as "echo"] ?? channelOf(n, A)!.effects?.[name as EffectName], `${name} ${id}`).toMatchObject(wert)
    }
  }
  const schluessel = [...namen.flatMap((n) => [`fx_${n}`, ...Object.keys(PRESETS[n]).map((id) => `fx_preset_${n}_${id}`)]), ...Object.keys(CHAINS).map((id) => `fx_chain_${id}`)]
  for (const sprache of [de, en] as Record<string, string>[]) expect(schluessel.filter((k) => !sprache[k])).toEqual([])
})
