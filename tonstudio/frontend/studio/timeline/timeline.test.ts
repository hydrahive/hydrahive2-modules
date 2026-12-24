import { describe, expect, it } from "vitest"
import { beatsBetween } from "../../core/meter"
import { Budget, placeTrack } from "../../core/place"
import type { MidiTrack, Note, Part, Pattern, SignaturePoint, Song } from "../../types"
import { barBeat, barEnd, barStretches, gridLines, SNAP_MODES, snapStep, snapTick, stepTick } from "./grid"
import { noteIndex, repeatTicks, visibleNotes } from "./notes"
import { buildScene, sameScene, visibleBlocks } from "./scene"
import { clampView, contentWidth, fitView, followView, MAX_CONTENT, tickToX, xToTick, zoomAt } from "./view"

const BAR = 1920
/** 4/4, ab Takt 3 3/4, ab Tick 6000 (mitten im Takt) 6/8 */
const WECHSEL: SignaturePoint[] = [{ tick: 0, num: 4, den: 4 }, { tick: 2 * BAR, num: 3, den: 4 }, { tick: 6000, num: 6, den: 8 }]
const block = (o: Partial<Part> = {}): Part => ({ id: "b", pattern_id: "p", tick_start: 0, length: BAR, offset: 0, mute: false, ...o })
const muster = (notes: Note[], length = BAR): Pattern => ({ name: "Muster", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events: [] })
const spur = (id: string, parts: Part[], o: Partial<MidiTrack> = {}) => ({
  id, kind: "midi", name: id, color: null, gain_db: 0, pan: 0, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, parts, ...o,
}) as MidiTrack
const song = (o: Partial<Song>) => ({
  tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], patterns: {}, tracks: [], ...o,
}) as unknown as Song

describe("Ausschnitt", () => {
  const view = { scale: 0.1, scroll: 300, width: 1000 }
  it("rechnet Ticks und Pixel hin und zurück", () => {
    expect(tickToX(view, 4000)).toBe(100)
    expect(xToTick(view, 100)).toBeCloseTo(4000)
    expect(xToTick(view, -9999)).toBe(0)
  })
  it("zoomt um die Stelle unter dem Zeiger und hält die Grenzen", () => {
    const end = 100_000
    for (const factor of [1.3, 0.8, 4]) {
      const z = zoomAt(view, factor, 400, end)
      expect(z.scale).toBeCloseTo(0.1 * factor)
      expect(xToTick(z, 400)).toBeCloseTo(xToTick(view, 400))
    }
    expect(zoomAt(view, 1e9, 0, end).scale).toBe(1)
    expect(zoomAt(view, 1e-9, 500, end)).toEqual({ scale: 0.01, scroll: 0, width: 1000 })
    expect(fitView(view, end)).toEqual({ scale: 0.01, scroll: 0, width: 1000 })
    expect(clampView({ ...view, scroll: 1e9 }, end).scroll).toBe(9000)
  })
  it("riesige Songs und Breite 0 bleiben endlich", () => {
    const z = zoomAt(fitView(view, 1e9), 1e12, 500, 1e9)
    expect(contentWidth(z, 1e9)).toBeCloseTo(MAX_CONTENT)
    expect(Number.isFinite(fitView({ ...view, width: 0 }, 1920).scale)).toBe(true)
  })
  it("blättert erst, wenn der Strich hinausläuft, und nicht über das Ende", () => {
    expect(followView(view, 11_000, 100_000)).toBe(view)
    expect(tickToX(followView(view, 12_500, 100_000), 12_500)).toBeCloseTo(100)
    expect(tickToX(followView(view, 1500, 100_000), 1500)).toBeCloseTo(100)
    const letzte = { ...view, scroll: 9000 }
    expect(followView(letzte, 99_900, 100_000)).toBe(letzte)
  })
})

describe("Raster", () => {
  const bars = barStretches(WECHSEL)
  it("Taktwechsel beginnen einen neuen Takt, auch mitten im alten", () => {
    // 3/4 ab 3840: Takte bei 3840 und 5280, der zweite wird bei 6000 abgeschnitten
    expect(bars.map((b) => [b.start, b.bar, b.length])).toEqual([[0, 1, 1920], [3840, 3, 1440], [6000, 5, 1440]])
    expect([0, 480, 1919, 3840, 5760, 6000, 6240, 7440].map((t) => Object.values(barBeat(bars, t)).join(".")))
      .toEqual(["1.1", "1.2", "1.4", "3.1", "4.2", "5.1", "5.2", "6.1"])
    expect([0, 1, 1920, 5300, 6001].map((t) => barEnd(bars, t))).toEqual([0, 1920, 1920, 6000, 7440])
  })
  it("Takte und Zählzeiten stimmen mit core/meter überein", () => {
    const lines = gridLines(bars, 0, 12_000, 0.05)
    expect(lines.map((l) => ({ tick: l.tick, accent: l.kind === "bar" }))).toEqual(beatsBetween(WECHSEL, 0, 12_000.5))
  })
  it("je Zoomstufe weniger Linien, nie dichter als erlaubt", () => {
    const eins = barStretches([{ tick: 0, num: 4, den: 4 }])
    const arten = (scale: number) => [...new Set(gridLines(eins, 0, 1000 / scale, scale).map((l) => l.kind))].sort()
    expect(arten(0.1)).toEqual(["bar", "beat", "sub"])
    expect(arten(0.03)).toEqual(["bar", "beat"])
    expect(arten(0.01)).toEqual(["bar"])
    for (const scale of [1, 0.1, 0.03, 0.01, 0.001, 0.00001]) {
      const lines = gridLines(eins, 0, 1000 / scale, scale)
      expect(lines.length).toBeLessThan(120)
      const nummern = lines.filter((l) => l.label !== undefined)
      nummern.slice(1).forEach((l, i) => expect((l.tick - nummern[i].tick) * scale).toBeGreaterThanOrEqual(48))
    }
    expect(gridLines(eins, 0, 40 * BAR, 0.01).filter((l) => l.label).slice(0, 4).map((l) => l.label)).toEqual([1, 5, 9, 13])
  })
  it("beim Rollen bleiben dieselben Linien und Nummern stehen", () => {
    for (const scale of [0.004, 0.02, 0.2]) {
      const alle = gridLines(bars, 0, 400_000, scale).filter((l) => l.tick >= 200_000 && l.tick <= 210_000)
      expect(gridLines(bars, 200_000, 210_000, scale).filter((l) => l.tick >= 200_000)).toEqual(alle)
    }
  })
  it("zeigt neue Taktarten und übersteht dichte Wechsel", () => {
    expect(gridLines(bars, 0, 8000, 0.1).filter((l) => l.signature).map((l) => l.signature)).toEqual(["4/4", "3/4", "6/8"])
    const viele = barStretches(Array.from({ length: 20_000 }, (_, i) => ({ tick: i * 480, num: 1 + (i % 2), den: 4 })))
    expect(gridLines(viele, 0, 20_000 * 480, 1000 / (20_000 * 480)).length).toBeLessThan(300)
  })
  it("rastet auf Takt, Schlag und Teile davon ein, passend zur Taktart", () => {
    const rast = (tick: number) => SNAP_MODES.map((m) => Math.round(snapTick(bars, tick, 0.001, m)))
    // Reihenfolge: wie sichtbar (hier Takte), Takt, Schlag, 1/2, 1/4, 1/8, 1/3, aus
    expect(rast(700)).toEqual([0, 0, 480, 720, 720, 720, 640, 700])
    expect(rast(3700)).toEqual([3840, 3840, 3840, 3600, 3720, 3720, 3680, 3700])
    // 6/8: Der Schlag ist ein Achtel
    expect(rast(6190)).toEqual([6000, 6000, 6240, 6240, 6180, 6180, 6160, 6190])
    expect(snapStep(bars, 4000, 1, "bar")).toBe(1440)
  })
  it("rastet auf die feinste sichtbare Linie ein und geht schrittweise", () => {
    expect(snapTick(bars, 500, 0.1)).toBe(480)
    expect(snapTick(bars, 700, 0.03)).toBe(480)
    expect(snapTick(bars, 1000, 0.01)).toBe(1920)
    expect([5500, 5900].map((t) => snapTick(bars, t, 0.001))).toEqual([5280, 6000])
    expect(stepTick(bars, 5280, 0.001, 1)).toBe(6000)
    expect(stepTick(bars, 6000, 0.001, -1)).toBe(5280)
    expect(stepTick(bars, 3840, 0.03, -1)).toBe(3360)
    expect(stepTick(bars, 100, 0.03, -1)).toBe(0)
    expect(stepTick(bars, 0, 0.03, -1)).toBe(0)
    expect(stepTick(bars, 480, 0.1, 1, true)).toBe(1920)
  })
})

describe("Noten im Block", () => {
  const pattern = muster([[1800, 600, 64, 90], [0, 240, 60, 90], [480, 3000, 62, 90], [2500, 10, 70, 90]])
  const gesehen = (part: Part, p: Pattern, from: number, to: number) => {
    const out: [number, number, number][] = []
    visibleNotes(part, p, from, to, 1, (...n) => out.push(n))
    return out.sort((a, b) => a[0] - b[0] || a[2] - b[2])
  }
  it.each([
    ["einfach", block()], ["wiederholt", block({ tick_start: 960, length: 5 * BAR + 700 })],
    ["mit Versatz", block({ tick_start: 480, length: 3 * BAR, offset: 700 })], ["Versatz über das Pattern hinaus", block({ length: 2 * BAR, offset: BAR + 480 })],
    ["kürzer als das Pattern", block({ length: 500 })],
  ])("%s: dieselben Noten wie Wiedergabe und Export, in jedem Ausschnitt", (_, part) => {
    const alle = placeTrack({ p: pattern }, spur("s", [part]), new Budget()).notes.map((n) => [n.start, n.end, n.pitch])
      .sort((a, b) => a[0] - b[0] || a[2] - b[2])
    expect(alle.length).toBeGreaterThan(1)
    expect(gesehen(part, pattern, 0, 1e6)).toEqual(alle)
    for (let from = 0; from < 6 * BAR; from += 333) {
      expect(gesehen(part, pattern, from, from + 400)).toEqual(alle.filter(([a, b]) => a < from + 400 && b > from))
    }
  })
  it("merkt sich die Sortierung je Notenliste", () => {
    expect(noteIndex(pattern)).toBe(noteIndex({ ...pattern, name: "anders" }))
    expect(noteIndex(pattern)).toMatchObject({ low: 60, high: 70, longest: 3000 })
  })
  it("Wiederholungen beginnen am Pattern-Anfang, auch mit Versatz", () => {
    expect(repeatTicks(block({ tick_start: 960, length: 5000 }), BAR, 0, 1e9)).toEqual([2880, 4800])
    expect(repeatTicks(block({ length: 4000, offset: 480 }), BAR, 0, 1e9)).toEqual([1440, 3360])
    expect(repeatTicks(block({ length: 1e9 }), BAR, 1e8, 1e8 + BAR)).toHaveLength(1)
  })
  it("ein riesiger Block kostet nur seinen Ausschnitt", () => {
    let n = 0
    visibleNotes(block({ length: 1e9 }), pattern, 5e8, 5e8 + BAR, 1, () => n++)
    expect(n).toBeLessThan(10)
  })
})

describe("Bild des Songs", () => {
  const s = song({
    patterns: { p: muster([[0, 240, 60, 90]]) }, tracks: [
      spur("a", [block(), block({ id: "c", tick_start: 4 * BAR, length: BAR + 1, mute: true })], { solo: true }), spur("b", [block({ pattern_id: "fehlt" })]),
      { ...spur("t", []), kind: "audio", clips: [{ id: "k", source_rel: "media/lied.mp3", t_start: 2, src_start: 1, src_end: 5 }] } as never],
  })
  it("Blöcke, Clips, stille Spuren und das Ende auf dem Taktstrich", () => {
    const { lanes, end } = buildScene(s)
    expect(lanes.map((l) => [l.quiet, l.blocks.length])).toEqual([[false, 2], [true, 0], [true, 1]])
    expect(lanes[0].blocks[1].mute).toBe(true)
    expect(lanes[2].blocks[0]).toMatchObject({ start: 1920, end: 5760, name: "t" })
    expect(end).toBe(6 * BAR)
    expect(visibleBlocks(lanes[0], BAR, 4 * BAR)).toEqual([])
    expect(visibleBlocks(lanes[0], BAR - 1, 4 * BAR + 1)).toHaveLength(2)
    expect(buildScene(song({})).end).toBe(4 * BAR)
  })
  it("Clips stehen auch auf einer Tempo-Rampe an ihrer Songstelle", () => {
    // Von 60 auf 120 über vier Viertel: 4·ln 1,5 s bis zur Mitte, 4·ln 2 s bis zum Ende, dann 0,5 s je Viertel
    const clip = { id: "k", source_rel: "a.wav", t_start: 4 * Math.log(1.5), src_start: 0, src_end: 4 * Math.log(2 / 1.5) + 1 }
    const { lanes } = buildScene(song({ tempo_map: [{ tick: 0, bpm: 60, ramp: true }, { tick: BAR, bpm: 120 }], tracks: [{ ...spur("t", []), kind: "audio", clips: [clip] } as never] }))
    expect(lanes[0].blocks[0].start).toBeCloseTo(960, 6)
    expect(lanes[0].blocks[0].end).toBeCloseTo(BAR + 960, 6)
  })
  it("Regler ändern das Bild nicht, Stumm und neue Blöcke schon", () => {
    const mit = (o: Partial<MidiTrack>) => ({ ...s, title: "neu", tracks: s.tracks.map((x, i) => (i === 0 ? { ...x, ...o } as MidiTrack : x)) })
    expect(sameScene(s, mit({ gain_db: -6, pan: 0.5, name: "x" }))).toBe(true)
    for (const o of [{ mute: true }, { solo: false }, { color: "#ffffff" }, { transpose: 1 }, { parts: [] }]) expect(sameScene(s, mit(o))).toBe(false)
    expect(sameScene(s, { ...s, patterns: { ...s.patterns } })).toBe(false)
    // Eine Kurve zählt nur mit ihrem Ende: Bis dorthin reicht die Zeitachse.
    const bis = (tick: number, value = 0) => mit({ automation: [{ param: "gain_db", on: true, points: [{ tick: 0, value }, { tick, value: -40 }] }] })
    expect([sameScene(bis(BAR), bis(BAR, 3)), sameScene(bis(BAR), bis(90 * BAR)), buildScene(bis(90 * BAR)).end]).toEqual([true, false, 90 * BAR])
  })
})
