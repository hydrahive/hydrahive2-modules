// Regeln, die für alle Noten-Werkzeuge gelten, an zufälligen Patterns, und ihr Tempo bei 15.000 Noten.
import { describe, expect, it } from "vitest"
import type { Note, Pattern } from "../types"
import { MAX_TICK } from "./limits"
import { addNote, brushNotes, eraseNotes, glueNotes, moveNotes, noteEnd, resizeNotes, splitNotes } from "./noteEdits"
import type { NoteEdit, NoteSet, NoteTool } from "./noteList"
import { equalLengths, invertNotes, legatoNotes, mirrorNotes, removeDoubles, transposeNotes } from "./noteTransform"

type Dice = (bis: number) => number
function wuerfel(seed: number): Dice {
  let a = seed
  return (bis) => {          // mulberry32
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * bis)
  }
}

interface Werkzeug {
  name: string
  /** Was mit der Zahl der Noten geschehen darf */
  zahl: "gleich" | "mehr" | "weniger"
  bau: (w: Dice, length: number) => NoteTool
}
/** Zahl um null, manchmal weit über jeden Rand */
const weg = (w: Dice, bis: number) => (w(5) === 0 ? 50 * bis : 1) * (w(2 * bis + 1) - bis)
const WERKZEUGE: Werkzeug[] = [
  { name: "addNote", zahl: "mehr", bau: (w, l) => { const n: Note = [weg(w, l), weg(w, 300), weg(w, 140), weg(w, 140), { s: -1 }]; return (p) => addNote(p, n) } },
  { name: "eraseNotes", zahl: "weniger", bau: () => eraseNotes },
  { name: "moveNotes", zahl: "gleich", bau: (w, l) => { const by = { ticks: weg(w, l), pitch: weg(w, 30) }; return (p, c) => moveNotes(p, c, by) } },
  { name: "moveNotes (Kopie)", zahl: "mehr", bau: (w, l) => { const by = { ticks: weg(w, l), pitch: weg(w, 30) }; return (p, c) => moveNotes(p, c, by, true) } },
  { name: "resizeNotes (Anfang)", zahl: "gleich", bau: (w, l) => { const by = weg(w, l), least = w(90); return (p, c) => resizeNotes(p, c, by, "start", least) } },
  { name: "resizeNotes (Ende)", zahl: "gleich", bau: (w, l) => { const by = weg(w, l), least = w(90); return (p, c) => resizeNotes(p, c, by, "end", least) } },
  { name: "splitNotes", zahl: "mehr", bau: (w, l) => { const at = w(l + 200) - 50; return (p, c) => splitNotes(p, c, at) } },
  { name: "glueNotes", zahl: "weniger", bau: () => glueNotes },
  { name: "brushNotes", zahl: "mehr", bau: (w, l) => { const s = { from: w(l), to: weg(w, l), pitch: w(128), step: 1 + w(200), length: w(300), velocity: w(140) }; return (p) => brushNotes(p, s) } },
  { name: "transposeNotes", zahl: "gleich", bau: (w) => { const by = weg(w, 30); return (p, c) => transposeNotes(p, c, by) } },
  { name: "invertNotes", zahl: "gleich", bau: () => invertNotes },
  { name: "mirrorNotes", zahl: "gleich", bau: () => mirrorNotes },
  { name: "legatoNotes", zahl: "gleich", bau: () => legatoNotes },
  { name: "equalLengths", zahl: "gleich", bau: (w) => { const l = weg(w, 500); return (p, c) => equalLengths(p, c, l) } },
  { name: "removeDoubles", zahl: "weniger", bau: () => removeDoubles },
]

/** Wenige Stellen und Töne, damit Überlappungen und Doppelte häufig sind. Der Zusatz macht jede Note erkennbar. */
function zufallsPattern(w: Dice): Pattern {
  const length = 1 + w(1920)
  const [stellen, toene, tief] = [1 + w(12), 1 + w(12), w(3) * 58]
  const notes = Array.from({ length: w(25) }, (_, i): Note =>
    [Math.floor((w(stellen) * length) / stellen), 1 + w(w(4) === 0 ? 3000 : 300), tief + w(toene), 1 + w(127), { s: i }])
  return { name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events: [] }
}

/** Die erste verletzte Regel oder nichts. Ein `expect` je Note wäre hier zu langsam. */
function verstoss(p: Pattern, chosen: NoteSet, e: NoteEdit, zahl: Werkzeug["zahl"]): string | undefined {
  const stelle = new Set(e.notes)
  if (stelle.size !== e.notes.length) return "Note steht zweimal in der Liste"
  if (![...e.chosen].every((n) => stelle.has(n))) return "Auswahl steht nicht in der Liste"
  for (const n of e.notes) {
    if (!n.slice(0, 4).every(Number.isInteger)) return `keine ganze Zahl: ${n}`
    if (n[0] < 0 || n[0] >= p.length || n[1] < 1 || noteEnd(n) > MAX_TICK || n[2] < 0 || n[2] > 127 || n[3] < 1 || n[3] > 127) return `außerhalb: ${n}`
  }
  const rest = p.notes.filter((n) => !chosen.has(n))
  if (!rest.every((n) => stelle.has(n))) return "nicht gewählte Note verändert"
  const namen = new Set(e.notes.map((n) => n[4]?.s))
  if (zahl !== "weniger" && !p.notes.every((n) => namen.has(n[4]?.s))) return "Note oder Zusatz verloren"
  const mehr = e.notes.length - p.notes.length
  if (zahl === "gleich" ? mehr !== 0 : zahl === "mehr" ? mehr < 0 : mehr > 0) return `Zahl der Noten: ${mehr}`
  const dieselben = mehr === 0 && e.notes.every((n, i) => n === p.notes[i])
  if (dieselben !== (e.notes === p.notes)) return "Liste und Änderung passen nicht zusammen"
  return undefined
}

describe("Zufällige Patterns", () => {
  it.each(WERKZEUGE)("$name hält die Regeln", ({ bau, zahl }) => {
    const w = wuerfel(20261223)
    let geaendert = 0
    for (let runde = 0; runde < 400; runde++) {
      const p = zufallsPattern(w)
      const anteil = w(4)          // 0 = keine, 3 = alle
      const chosen = new Set(p.notes.filter(() => w(3) < anteil))
      const vorher = JSON.stringify(p)
      const e = bau(w, p.length)(p, chosen)
      expect(verstoss(p, chosen, e, zahl), `Runde ${runde}: ${vorher}`).toBeUndefined()
      expect(JSON.stringify(p)).toBe(vorher)
      if (e.notes !== p.notes) geaendert++
    }
    expect(geaendert).toBeGreaterThan(40)      // sonst prüft der Test nichts
  })

  it("Gruppen behalten beim Verschieben ihre Abstände", () => {
    const w = wuerfel(7)
    for (let runde = 0; runde < 400; runde++) {
      const p = zufallsPattern(w)
      const e = moveNotes(p, new Set(p.notes), { ticks: weg(w, p.length), pitch: weg(w, 30) })
      const wege = new Set(e.notes.map((n, i) => `${n[0] - p.notes[i][0]} ${n[2] - p.notes[i][2]}`))
      expect(wege.size).toBeLessThanOrEqual(1)
    }
  })
})

describe("Tempo bei 15.000 Noten, alle gewählt", () => {
  const w = wuerfel(3)
  const length = 480 * 4 * 400
  const notes = Array.from({ length: 15_000 }, (): Note => [w(length / 60) * 60, 30 + w(900), 24 + w(80), 1 + w(127)])
  const p: Pattern = { name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events: [] }
  const chosen = new Set(notes)
  const FESTE: [string, () => NoteEdit][] = [
    ["addNote", () => addNote(p, [7, 100, 60, 90])],
    ["eraseNotes", () => eraseNotes(p, chosen)],
    ["moveNotes", () => moveNotes(p, chosen, { ticks: 60, pitch: 1 })],
    ["moveNotes (Kopie)", () => moveNotes(p, chosen, { ticks: 60, pitch: 1 }, true)],
    ["resizeNotes (Anfang)", () => resizeNotes(p, chosen, 10, "start")],
    ["resizeNotes (Ende)", () => resizeNotes(p, chosen, 60, "end")],
    ["splitNotes", () => splitNotes(p, chosen, length / 2 + 1)],
    ["glueNotes", () => glueNotes(p, chosen)],
    ["brushNotes", () => brushNotes(p, { from: 0, to: length, pitch: 60, step: 120, length: 100, velocity: 90 })],
    ["transposeNotes", () => transposeNotes(p, chosen, 3)],
    ["invertNotes", () => invertNotes({ ...p, notes: [...notes, [0, 1, 0, 1]] }, chosen)],
    ["mirrorNotes", () => mirrorNotes(p, chosen)],
    ["legatoNotes", () => legatoNotes(p, chosen)],
    ["equalLengths", () => equalLengths(p, chosen, 240)],
    ["removeDoubles", () => removeDoubles(p, chosen)],
  ]
  it.each(FESTE)("%s bleibt unter 16 ms", (name, lauf) => {
    const zeiten = Array.from({ length: 15 }, () => {
      const t0 = performance.now()
      lauf()
      return performance.now() - t0
    }).sort((a, b) => a - b)
    if (process.env.NOTEN_ZEITEN) console.log(`${name}: Median ${zeiten[7].toFixed(2)} ms, schlechteste ${zeiten[14].toFixed(2)} ms`)
    expect(lauf().notes).not.toBe(notes)
    expect(zeiten[7]).toBeLessThan(16)      // Median: Ein Aussetzer des Rechners zählt nicht
  })
})
