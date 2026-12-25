// Zeilenvergleich: Beide Texte müssen aus dem Ergebnis wieder genau entstehen, auch bei höchstlangen in kurzer Zeit.
import { describe, expect, it } from "vitest"
import { MAX_LYRICS } from "../core/lyrics"
import { seededRandom } from "../core/random"
import { foldDiff, lineDiff, type DiffLine } from "./lineDiff"
import { isLyrics } from "./lyricsProposal"

const ZEICHEN = { same: " ", added: "+", removed: "-" }
const kurz = (d: DiffLine[]) => d.map((x) => ZEICHEN[x.kind] + x.text)
const text = (d: DiffLine[], ohne: DiffLine["kind"]) => d.filter((x) => x.kind !== ohne).map((x) => x.text).join("\n")
/** Vergleicht und prüft dabei, dass nichts verloren geht. */
function diff(before: string, after: string): DiffLine[] {
  const d = lineDiff(before, after)
  expect(text(d, "added") === before && text(d, "removed") === after).toBe(true)
  return d
}
const gleiche = (d: DiffLine[]) => d.filter((x) => x.kind === "same").length

describe("Zeilenvergleich", () => {
  it("geänderte, neue und entfernte Zeilen in Lesereihenfolge, zuerst das Entfernte", () => {
    expect(kurz(diff("[Verse 1]\nAlt\n\n[Chorus]\nLa", "[Verse 1]\nNeu\nMehr\n\n[Chorus]\nLa"))).toEqual([" [Verse 1]", "-Alt", "+Neu", "+Mehr", " ", " [Chorus]", " La"])
    expect(kurz(diff("a\nb\nc", "b\nc\nd"))).toEqual(["-a", " b", " c", "+d"])
    expect(kurz(diff("a\nb", "b\na"))).toHaveLength(3)
  })
  it("leere Texte, Leerzeilen am Rand und gleiche Texte", () => {
    expect([diff("", ""), kurz(diff("", "a\n")), kurz(diff("a", ""))]).toEqual([[], ["+a", "+"], ["-a"]])
    expect(kurz(diff("a", "a\n"))).toEqual([" a", "+"])
    expect(kurz(diff("\n\na\n", "\n\na\n"))).toEqual([" ", " ", " a", " "])
  })
  it("Zufallstexte: nichts geht verloren, und es bleibt so viel gleich wie möglich", () => {
    const wuerfel = seededRandom(7), zahl = (n: number) => Math.floor(wuerfel() * n)
    const laengste = (a: string[], b: string[]) => {
      let vor = Array<number>(b.length + 1).fill(0)
      for (const x of a) { const jetzt = [0]; b.forEach((y, j) => jetzt.push(x === y ? vor[j] + 1 : Math.max(vor[j + 1], jetzt[j]))); vor = jetzt }
      return vor[b.length]
    }
    for (let i = 0; i < 400; i++) {
      const zeilen = () => Array.from({ length: zahl(14) }, () => ["", "a", "b", "c", "[Chorus]", `z${zahl(30)}`][zahl(6)])
      const a = zeilen().join("\n"), b = zeilen().join("\n")
      expect(gleiche(diff(a, b))).toBe(laengste(a ? a.split("\n") : [], b ? b.split("\n") : []))
    }
  })
  it("lange Zufallstexte über der Grenze der genauen Rechnung", () => {
    const wuerfel = seededRandom(3)
    for (const verschiedene of [3, 300, 1e6]) {
      const a = Array.from({ length: 6000 }, () => `${Math.floor(wuerfel() * verschiedene)}`)
      const b = a.flatMap((x) => (wuerfel() < 0.05 ? [] : wuerfel() < 0.05 ? [x, "neu"] : [x]))
      const d = diff(a.join("\n"), b.join("\n"))
      if (verschiedene === 1e6) expect(gleiche(d)).toBeGreaterThan(5000)
    }
  })
  const kuerzen = (s: string) => s.slice(0, MAX_LYRICS)
  const reihe = (zeile: (i: number) => string) => kuerzen(Array.from({ length: MAX_LYRICS / 2 }, (_, i) => zeile(i)).join("\n"))
  const LANG: Record<string, [string, string]> = {
    "lauter verschiedene": [reihe((i) => `a${i.toString(36)}`), reihe((i) => `b${i.toString(36)}`)],
    "umgekehrte Reihenfolge": [reihe((i) => i.toString(36)), reihe((i) => i.toString(36)).split("\n").reverse().join("\n")],
    "zwei Zeilen im Wechsel": [reihe((i) => (i % 2 ? "a" : "b")), reihe((i) => (i % 3 ? "a" : "b"))],
    "nur Leerzeilen": ["\n".repeat(MAX_LYRICS), "\n".repeat(MAX_LYRICS - 1) + "x"],
    "jede Zeile zweimal": [reihe((i) => (i >> 1).toString(36)), reihe((i) => ((i * 7919) % 20_011 >> 1).toString(36))],
  }
  it.each(Object.keys(LANG))("höchstlang: %s", (name) => {
    const [a, b] = LANG[name]
    lineDiff(a, b)
    const start = performance.now()
    const d = lineDiff(a, b)
    const ms = performance.now() - start
    console.info(`Zeilenvergleich, ${name}: ${a.split("\n").length} Zeilen, ${ms.toFixed(1)} ms`)
    expect(text(d, "added") === a && text(d, "removed") === b).toBe(true)
    expect(ms).toBeLessThan(400)          // Ziel sind 50 ms, die Rechner auf GitHub sind langsamer und ausgelastet.
  })
  it("erkennt die Art", () => {
    expect([isLyrics({ kind: "lyrics" }), isLyrics({ kind: "bass" }), isLyrics({ kind: "arrangement" })]).toEqual([true, false, false])
  })
})

describe("gleiche Zeilen weglassen", () => {
  const kurz = (before: string, after: string) => foldDiff(lineDiff(before, after)).map((x) => (x.kind === "gap" ? x.count : `${{ same: " ", added: "+", removed: "-" }[x.kind]}${x.text}`))
  const zehn = [..."abcdefghij"]
  it("zwei davor, zwei dahinter, am Rand nur auf einer Seite", () => {
    expect(kurz(zehn.join("\n"), zehn.map((x) => (x === "e" ? "E" : x)).join("\n"))).toEqual([2, " c", " d", "-e", "+E", " f", " g", 3])
  })
  it("eine einzelne Zeile bleibt stehen, gleiche Texte sind eine Lücke, leere nichts", () => {
    expect(kurz("a\nb\nc\nd\ne\nf\ng", "A\nb\nc\nd\ne\nf\nG")).toEqual(["-a", "+A", " b", " c", " d", " e", " f", "-g", "+G"])
    expect([kurz(zehn.join("\n"), zehn.join("\n")), kurz("", "")]).toEqual([[10], []])
  })
})
