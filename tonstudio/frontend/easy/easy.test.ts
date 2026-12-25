// Einfache Ansicht ohne Oberfläche: Jedes Feld lässt sich einschalten und passt zu den Akkorden, und alle Pads passen zueinander.
import { describe, expect, it } from "vitest"
import { Budget, placeTrack } from "../core/place"
import { chordTones } from "../edit/chordNames"
import { inScale, scaleOf } from "../edit/scales"
import { loadTemplate, TEMPLATES, templateSong } from "../templates"
import type { MidiTrack, Song } from "../types"
import { PAD_ROWS, padSong } from "./padSong"
import { cellOf, columnAt, columnsOf, rowsOf, toggleCell } from "./parts"
import { styleSong } from "./styleSong"

const heard = (s: Song, t: MidiTrack) => placeTrack(s.patterns, t, new Budget()).notes.map(({ start, end, written, velocity }) => [start, end, written, velocity])
const all = (s: Song) => rowsOf(s).map((t) => heard(s, t))

describe.each(TEMPLATES.map((t) => t.id))("Stil %s", (id) => {
  const make = async () => styleSong(await loadTemplate(id), "x", (n) => n) as Song
  it("klingt zu Beginn genau wie die Vorlage", async () => {
    expect(all(await make())).toEqual(all(await templateSong(id, "x") as Song))
  })
  it("jedes Feld lässt sich schalten, und zweimal schalten ändert nichts am Klang", async () => {
    const s = await make()
    expect(columnsOf(s).length).toBe(4)
    for (const t of rowsOf(s)) for (const c of columnsOf(s)) {
      const before = cellOf(s, t, c), once = toggleCell(s, t.id, c.id), row = rowsOf(once).find((x) => x.id === t.id)!
      expect(before).not.toBe("none")
      expect(cellOf(once, row, c)).toBe(before === "on" ? "off" : "on")
      for (const other of columnsOf(s)) if (other !== c) expect(cellOf(once, row, other)).toBe(cellOf(s, t, other))
      expect(all(toggleCell(once, t.id, c.id))).toEqual(all(s))
    }
  })
  it("alles eingeschaltet: Töne liegen in der Tonart oder im Akkord", async () => {
    let s = await make()
    for (const t of rowsOf(s)) for (const c of columnsOf(s)) if (cellOf(s, t, c) === "off") s = toggleCell(s, t.id, c.id)
    const scale = scaleOf(s["key"])!
    for (const t of rowsOf(s)) if (!t.instrument.drums) for (const [start, , pitch] of heard(s, t)) {
      const chord = chordTones(s.chords.findLast((c) => c.tick <= start)!.name)!
      expect(inScale(scale, pitch) || chord.tones.includes(pitch % 12) || chord.bass === pitch % 12, `${t.name} ${start} ${pitch}`).toBe(true)
    }
  })
})

describe("Teile", () => {
  it("ein Block über mehrere Teile wird nur im gewählten stumm", async () => {
    const s = await templateSong("rock", "x") as Song, [a, b, c] = columnsOf(s), drums = rowsOf(s)[0]
    const long = { ...drums, parts: [{ ...drums.parts[0], tick_start: 0, length: c.tick_end, offset: 0 }] }
    const one = { ...s, tracks: [long, ...s.tracks.slice(1)] }, next = toggleCell(one, long.id, b.id), row = rowsOf(next)[0]
    expect([a, b, c].map((x) => cellOf(next, row, x))).toEqual(["on", "off", "on"])
    expect(next.tracks[1]).toBe(one.tracks[1])
    expect(columnAt([a, b, c], b.tick_start)).toBe(b.id)
    expect(columnAt([a, b, c], c.tick_end)).toBeNull()
  })
  it("wo nichts steht, ändert sich nichts", async () => {
    const s = await templateSong("rock", "x") as Song
    expect(cellOf(s, rowsOf(s)[1], columnsOf(s)[0])).toBe("none")
    expect(toggleCell(s, rowsOf(s)[1].id, columnsOf(s)[0].id)).toBe(s)
  })
})

describe("Losspielen", () => {
  const song = padSong({ title: "x", track: (id) => id, piece: (id) => id })
  it("jede Noten-Spur hat drei Stücke aus ganzen Takten, nur mit Tönen, die sich nie reiben", () => {
    for (const t of song.tracks) if (t.kind === "midi") for (const slot of PAD_ROWS) {
      const { length, notes } = song.patterns[t.slots![slot]!]
      expect([length % 1920, notes.length > 0]).toEqual([0, true])
      for (const [tick, duration, pitch] of notes) {
        expect(tick + duration).toBeLessThanOrEqual(length)
        if (!t.instrument.drums) expect([0, 2, 4, 7, 9]).toContain(pitch % 12)
      }
    }
  })
})
