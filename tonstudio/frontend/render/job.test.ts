import { describe, expect, it } from "vitest"
import { parseJob } from "./job"
import { asRenderError, RenderError } from "./renderError"
import { EngineError } from "../engine/errors"
import { audioTrack, clip, job, lyricsProposal, midiTrack, mixProposal, notesProposal, orderProposal, SECRET, section, song, WORKLETS } from "./testJob"

/** Code und Stelle des Fehlers */
function refused(source: unknown): [code: string, at?: string] {
  try {
    parseJob(typeof source === "string" ? source : JSON.stringify(source))
  } catch (e) {
    if (!(e instanceof RenderError)) throw e
    expect(e.message).not.toContain(SECRET)
    return e.at === undefined ? [e.code] : [e.code, e.at]
  }
  throw new Error("Der Auftrag wurde angenommen")
}

describe("Auftrag", () => {
  it("nimmt einen richtigen an, als Taktbereich oder ganzen Song", () => {
    const { range, output, sounds, banks, proposal, sampleRate } = parseJob(JSON.stringify(job({ banks: { builtin: 5 } })))
    expect([range, sampleRate, proposal]).toEqual([{ from: 0, to: 480 }, 48000, null])
    expect([output, sounds.get(SECRET)?.fd, banks.get("builtin")]).toEqual([3, 4, 5])
    expect(parseJob(JSON.stringify(job({ range: "song" }))).range).toBeNull()
  })

  it("nimmt Vorschläge für Noten, Ablauf und Mix an", () => {
    const mix = mixProposal([{ kind: "master", id: null, values: { gain_db: { before: 0, after: -3 } } }, { kind: "track", id: "a", values: { mute: { before: false, after: true } } }])
    for (const proposal of [notesProposal(), orderProposal([section("x", 0, 480)], ["x", "x"]), mix]) {
      expect(parseJob(JSON.stringify(job({ proposal }))).proposal).toEqual(proposal)
    }
  })

  it("lehnt kaputtes JSON ab, ohne es zu zitieren", () => {
    expect(refused(`{"song": "${SECRET}"`)).toEqual(["job_invalid"])
    expect(refused("")).toEqual(["job_invalid"])
    expect(refused([])).toEqual(["job_invalid", "job"])
  })

  it.each([
    [{ song: null }, "song"],
    [{ song: { ...song([]), format_version: 1 } }, "song.format"],
    [{ song: { ...song([]), tempo_map: [] } }, "song.tempo_map"],
    [{ song: { ...song([]), tracks: {} } }, "song.tracks"],
    [{ song: song([{ ...audioTrack(), kind: SECRET }]) }, "song.tracks[0].kind"],
    [{ song: song([audioTrack([clip({ source_rel: 7 })])]) }, "song.tracks[0].clips[0].source_rel"],
    [{ song: song([midiTrack("builtin", { pads: { [SECRET]: {} } })]) }, "song.tracks[0].pads"],
    [{ range: undefined }, "range"],
    [{ range: SECRET }, "range"],
    [{ range: { from_tick: -1, to_tick: 5 } }, "range.from_tick"],
    [{ range: { from_tick: 0.5, to_tick: 5 } }, "range.from_tick"],
    [{ range: { from_tick: 5, to_tick: 5 } }, "range.to_tick"],
    [{ range: { from_tick: 0 } }, "range.to_tick"],
    [{ proposal: SECRET }, "proposal"],
    [{ proposal: lyricsProposal() }, "proposal.kind"],
    [{ proposal: { ...notesProposal(), pattern: null } }, "proposal.pattern"],
    [{ proposal: notesProposal({ track_id: null }) }, "proposal.target.new_track"],
    [{ proposal: orderProposal([], ["x"]) }, "proposal.sections"],
    [{ proposal: mixProposal([{ kind: "track", id: "a", values: { [SECRET]: { before: 0, after: "laut" } } }]) }, "proposal.changes[0].values[0].after"],
    [{ sampleRate: 22050 }, "sampleRate"],
    [{ output: 1 }, "output"],
    [{ output: 3.5 }, "output"],
    [{ output: 4 }, "output"],
    [{ banks: [] }, "banks"],
    [{ banks: { [SECRET]: "5" } }, "banks[0]"],
    [{ sounds: { [SECRET]: 4 } }, "sounds[0]"],
    [{ sounds: { [SECRET]: { fd: 4, frames: 0, channels: 1 } } }, "sounds[0].frames"],
    [{ sounds: { [SECRET]: { fd: 4, frames: 10, channels: 6 } } }, "sounds[0].channels"],
    [{ worklets: { ...WORKLETS, synth: "https://example.org/x.js" } }, "worklets.synth"],
    [{ worklets: {} }, "worklets.synth"],
  ])("lehnt falsche Werte ab und nennt die Stelle: %#", (more, at) => {
    expect(refused(job(more))).toEqual(["job_invalid", at])
  })
})

describe("Fehlercodes", () => {
  it("übersetzt die des Klangmotors und findet den Grund darin", () => {
    expect(asRenderError(new EngineError("too_many_events")).code).toBe("too_many_events")
    expect(asRenderError(new EngineError("stretch_unavailable"), "x").at).toBe("x")
    const reason = new RenderError("bank_missing", "song.tracks[0].instrument")
    expect(asRenderError(new EngineError("soundfont_unavailable", reason))).toBe(reason)
    expect(asRenderError(new Error(SECRET)).message).toBe("render_failed")
    expect(asRenderError(Object.assign(new Error(SECRET), { code: "constructor" })).code).toBe("render_failed")
  })
})
