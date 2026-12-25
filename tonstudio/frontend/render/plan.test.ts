import { describe, expect, it } from "vitest"
import type { MidiTrack } from "../types"
import { parseJob } from "./job"
import { MAX_RENDER_S, planOf } from "./plan"
import { RenderError } from "./renderError"
import { audioTrack, clip, job, midiTrack, mixProposal, notesProposal, orderProposal, pattern, SECRET, section, song } from "./testJob"

const plan = (more: object) => planOf(parseJob(JSON.stringify(job(more))))
function refused(more: object): [code: string, at?: string] {
  try {
    plan(more)
  } catch (e) {
    if (!(e instanceof RenderError)) throw e
    expect(e.message).not.toContain(SECRET)
    return e.at === undefined ? [e.code] : [e.code, e.at]
  }
  throw new Error("Der Auftrag wurde angenommen")
}
const part = (tick_start = 0, length = 1920) => ({ id: `b${tick_start}`, pattern_id: "p", tick_start, length, offset: 0, mute: false })
/** Song mit einer MIDI-Spur, die zwei Takte lang spielt */
const played = (more: object = {}, others: object[] = []) => ({ ...song([midiTrack("builtin", { parts: [part(), part(1920)] }), ...others]), patterns: { p: pattern() }, ...more })
const banks = { builtin: 5 }
const pads = { 38: { source_rel: SECRET, start_s: 0, end_s: null, tune: 0, gain_db: 0, pan: 0, choke: 0 } }

describe("Bereich", () => {
  it("Takte über einen Tempowechsel hinweg", () => {
    // Takt 1 mit 120 BPM dauert 2 s, Takt 2 mit 60 BPM 4 s
    const slower = played({ tempo_map: [{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 60 }] })
    expect(plan({ song: slower, banks, range: { from_tick: 960, to_tick: 2880 } }).range).toEqual({ from: 1, to: 4, keep: 4 })
  })

  it("ganzer Song mit Ausklang", () => {
    const { range } = plan({ song: played(), banks, range: "song" })
    expect([range.from, range.end, range.keep]).toEqual([0, 4, 4])
    expect(range.to).toBeGreaterThan(4)
  })

  it("leerer Song und zu lange Stücke", () => {
    for (const range of ["song", { from_tick: 0, to_tick: 480 }]) expect(refused({ song: song([midiTrack()]), banks, range })).toEqual(["empty"])
    const ticks = MAX_RENDER_S * 960
    expect(plan({ song: played(), banks, range: { from_tick: 0, to_tick: ticks } }).range.to).toBe(MAX_RENDER_S)
    expect(refused({ song: played(), banks, range: { from_tick: 0, to_tick: ticks + 1 } })).toEqual(["too_long", "range"])
  })

  it("der Limiter der Summe kommt später, der Ausgleich steht im Plan", () => {
    const limiter = (on: boolean) => played({ master: { gain_db: 0, loudness_lufs: -14, limiter: { on, ceiling_db: -1, release_ms: 100 } } })
    expect([true, false].map((on) => plan({ song: limiter(on), banks }).late)).toEqual([239, 0])
  })
})

describe("Was gebraucht wird", () => {
  it("nennt die Stelle im Song, wie er im Auftrag steht", () => {
    const early = clip({ id: "vorbei", source_rel: "andere.wav" }), late = clip({ t_start: 2 })
    const order = { song: song([midiTrack("builtin", { mute: true }), audioTrack([early, late])]), banks, sounds: {} }
    expect(refused({ ...order, range: { from_tick: 1920, to_tick: 2400 } })).toEqual(["sound_missing", "song.tracks[1].clips[1]"])
    expect(refused({ song: played({}, [midiTrack("a".repeat(32), { id: "m2" })]), banks })).toEqual(["bank_missing", "song.tracks[1].instrument"])
    expect(refused({ song: played({}, [midiTrack("builtin", { id: "m2", pads })]), banks, sounds: {} })).toEqual(["sound_missing", "song.tracks[1].pads[38]"])
  })

  it("Stummes, Clips außerhalb und Launchpad-Plätze werden nicht verlangt", () => {
    const slots = { A: { source_rel: "loop.wav", start_s: 0, end_s: null, bars: 1, gain_db: 0 } }
    const silent = [{ ...audioTrack(), mute: true }, midiTrack("a".repeat(32), { id: "m2", mute: true, pads }), { ...audioTrack([clip({ t_start: 3 })]), id: "a2", slots }]
    const { needs } = plan({ song: played({}, silent), banks, sounds: {} })
    // Die Klangbank einer stummen Spur ersetzt eine vorhandene.
    expect(needs.map((n) => n.id)).toEqual(["builtin", "builtin"])
  })
})

describe("Vorschlag", () => {
  const sections = [section("x", 0, 1920), section("y", 1920, 3840)]

  it("Noten kommen als neuer Block auf ihre Spur oder auf eine neue", () => {
    const own = plan({ song: played(), banks, proposal: notesProposal() }).song.tracks[0] as MidiTrack
    expect(own.parts.map((p) => p.tick_start)).toEqual([0, 1920, 1920])
    const target = { track_id: null, new_track: { name: SECRET, program: 33, drums: false } }
    const { song: made, needs } = plan({ song: song([midiTrack()]), banks, proposal: notesProposal(target), range: { from_tick: 1920, to_tick: 3840 } })
    expect((made.tracks[1] as MidiTrack).instrument.program).toBe(33)
    expect(needs.map((n) => n.at)).toEqual(["song.tracks[0].instrument", "proposal"])
  })

  it("Ablauf ändert die Länge, erst danach gilt der Bereich", () => {
    const proposal = orderProposal(sections, ["x", "y", "x"])
    expect(plan({ song: played({ sections }), banks, proposal, range: "song" }).range.end).toBe(6)
    // Der Clip aus Abschnitt x klingt nun auch in Takt 3. Gemeldet wird seine Stelle im Song des Auftrags.
    const moved = { song: played({ sections }, [audioTrack()]), banks, sounds: {}, proposal, range: { from_tick: 3840, to_tick: 5760 } }
    expect(refused(moved)).toEqual(["sound_missing", "song.tracks[1].clips[0]"])
  })

  it("Mix stellt die Regler, auch eine laut gestellte Spur braucht dann ihre Dateien", () => {
    const quiet = { ...audioTrack(), mute: true }, values = { gain_db: { before: 0, after: -6 }, mute: { before: true, after: false } }
    const order = { song: song([quiet]), proposal: mixProposal([{ kind: "track", id: "a", values }]) }
    expect(plan(order).song.tracks[0]).toMatchObject({ gain_db: -6, mute: false })
    expect(refused({ ...order, sounds: {} })).toEqual(["sound_missing", "song.tracks[0].clips[0]"])
  })

  it("passt er nicht mehr zum Song, ist er veraltet", () => {
    const moved = [section("x", 0, 960), section("y", 1920, 3840)]
    const mix = mixProposal([{ kind: "track", id: "weg", values: { gain_db: { before: 0, after: 1 } } }])
    const reasons = { proposal_track: notesProposal({ track_id: "weg" }), proposal_pitch: notesProposal({ transpose: 100 }), proposal_sections: orderProposal(moved, ["y"]), proposal_channel: mix }
    for (const [reason, proposal] of Object.entries(reasons)) expect(refused({ song: played({ sections }), banks, proposal })).toEqual(["proposal_stale", reason])
  })

  it("Noten für eine stumme Spur wecken sie wie beim Anhören im Studio, auch neben einem Solo", () => {
    const quiet = song([midiTrack("builtin", { mute: true, pads }), { ...audioTrack(), solo: true }]), all = { [SECRET]: { fd: 4, frames: 24000, channels: 1 } }
    expect(plan({ song: quiet, banks, sounds: all, proposal: notesProposal() }).song.tracks[0]).toMatchObject({ mute: false, solo: true })
    expect(refused({ song: song([midiTrack("builtin", { mute: true, pads })]), banks, sounds: {}, proposal: notesProposal() })).toEqual(["sound_missing", "song.tracks[0].pads[38]"])
  })
})
