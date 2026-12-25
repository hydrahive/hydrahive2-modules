import { describe, expect, it } from "vitest"
import { MAX_RENDER_S, needs, parseJob } from "./job"
import { asRenderError, RenderError } from "./renderError"
import { EngineError } from "../engine/errors"
import { audioTrack, clip, job, midiTrack, SECRET, song, WORKLETS } from "./testJob"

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
  it("nimmt einen richtigen an, `end` darf fehlen", () => {
    const { range, output, sounds, banks } = parseJob(JSON.stringify(job({ end: undefined, banks: { builtin: 5 } })))
    expect(range).toEqual({ from: 0, to: 0.5, sampleRate: 48000 })
    expect([output, sounds.get(SECRET)?.fd, banks.get("builtin")]).toEqual([3, 4, 5])
    expect(parseJob(JSON.stringify(job())).range.end).toBe(0.5)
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
    [{ from: "0" }, "from"],
    [{ from: -1 }, "from"],
    [{ to: 0 }, "to"],
    [{ to: null }, "to"],
    [{ end: "später" }, "end"],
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

  it("lehnt zu lange Stücke ab", () => {
    expect(parseJob(JSON.stringify(job({ from: 100, to: 100 + MAX_RENDER_S }))).range.to).toBe(100 + MAX_RENDER_S)
    expect(refused(job({ to: MAX_RENDER_S + 0.1 }))).toEqual(["too_long", "to"])
  })

  it("nennt die Spur, der eine Klangbank oder ein Klang fehlt", () => {
    const pads = { 38: { source_rel: SECRET, start_s: 0, end_s: null, tune: 0, gain_db: 0, pan: 0, choke: 0 } }
    expect(refused(job({ song: song([audioTrack(), midiTrack("a".repeat(32))]), banks: { builtin: 5 } }))).toEqual(["bank_missing", "song.tracks[1].instrument"])
    expect(refused(job({ sounds: {} }))).toEqual(["sound_missing", "song.tracks[0].clips[0]"])
    expect(refused(job({ song: song([midiTrack("builtin", { pads })]), banks: { builtin: 5 }, sounds: {} }))).toEqual(["sound_missing", "song.tracks[0].pads[38]"])
  })

  it("Loops auf Launchpad-Plätzen einer Audiospur braucht der Render nicht", () => {
    const slots = { A: { source_rel: "loop.wav", start_s: 0, end_s: null, bars: 1, gain_db: 0 } }
    const parsed = parseJob(JSON.stringify(job({ song: song([{ ...audioTrack(), slots }]) })))
    expect("slots" in parsed.song.tracks[0]).toBe(false)
    expect(needs(parsed.song).map((n) => n.id)).toEqual([SECRET])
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
