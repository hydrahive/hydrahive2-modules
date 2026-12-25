import { expect, it } from "vitest"
import { clefsFor, guessTonality, keyAlter, spell, tonalityOf, type Letter } from "./spelling"

const BUCHSTABEN = [..."CDEFGAB"] as Letter[]
const ton = (pitch: number, tonart: string) => { const { step, alter, octave } = spell(pitch, tonalityOf(tonart)!); return `${step}${["b", "", "#"][alter + 1]}${octave}` }
const noten = (...pitches: number[]) => pitches.map((pitch, i) => ({ start: i * 480, end: i * 480 + 480, pitch }))

it("Tonarten, auch deutsch geschrieben, mit höchstens sieben Vorzeichen", () => {
  const zahl = (name: string) => tonalityOf(name)?.fifths
  expect(["C major", "G major", "F major", "D minor", "A minor", "F# major", "Gb major", "C# major", "Cb major", "Eb minor", "A# minor", "D-Moll", "Bb-Dur"].map(zahl)).toEqual([0, 1, -1, -1, 0, 6, -6, 7, -7, -6, 7, -1, -2])
  expect(["G# major", "D# major", "Fb major"].map(zahl)).toEqual([-4, -3, 4])
  expect([tonalityOf(null), tonalityOf("quatsch"), tonalityOf("G7"), tonalityOf("C/G")]).toEqual([null, null, null, null])
})
it("Vorzeichen, die in der Tonart schon stehen", () => {
  const vor = (name: string) => BUCHSTABEN.map((x) => ["b", "", "#"][keyAlter(tonalityOf(name)!, x) + 1] && x).join("")
  expect([vor("D major"), vor("Eb major"), vor("C# major"), vor("C major")]).toEqual(["CF", "EAB", "CDEFGAB", ""])
})
it("Töne nach Tonart, Leitton in Moll, Oktave nach dem Buchstaben", () => {
  expect([60, 61, 63, 66, 68, 70].map((p) => ton(p, "C major"))).toEqual(["C4", "C#4", "D#4", "F#4", "G#4", "A#4"])
  expect([61, 63, 66, 68, 70].map((p) => ton(p, "F major"))).toEqual(["Db4", "Eb4", "Gb4", "Ab4", "Bb4"])
  expect([ton(68, "A minor"), ton(66, "G minor"), ton(61, "D minor"), ton(63, "D minor"), ton(64, "F minor")]).toEqual(["G#4", "F#4", "C#4", "Eb4", "E4"])
  expect([ton(60, "C# major"), ton(59, "Cb major"), ton(65, "F# major"), ton(0, "C major"), ton(127, "C major")]).toEqual(["B#3", "Cb4", "E#4", "C-1", "G9"])
})
it("jeder Ton in jeder Tonart ergibt wieder dieselbe Tonhöhe", () => {
  for (let fifths = -7; fifths <= 7; fifths++) for (const minor of [false, true]) for (let pitch = 0; pitch < 128; pitch++) {
    const { step, alter, octave } = spell(pitch, { fifths, minor })
    expect((octave + 1) * 12 + [0, 2, 4, 5, 7, 9, 11][BUCHSTABEN.indexOf(step)] + alter).toBe(pitch)
  }
})
it("Tonart raten: wenige Vorzeichen, sonst nach den Noten", () => {
  expect([noten(), noten(60, 64, 67), noten(62, 66, 69, 73), noten(65, 70, 63, 60), noten(61, 66, 68, 70, 63, 65, 71)].map((n) => guessTonality(n).fifths)).toEqual([0, 0, 2, -2, 6])
})
it("Schlüssel nach Lage, zwei Systeme nur bei großem Umfang", () => {
  const schluessel = (...p: number[]) => clefsFor(noten(...p)).map((c) => `${c.sign}${c.octave || ""}`).join(" ")
  expect([schluessel(), schluessel(60, 67, 72), schluessel(40, 43, 48), schluessel(28, 31, 33), schluessel(96, 98), schluessel(40, 47, 64, 72), schluessel(55, 60, 64)]).toEqual(["G", "G", "F", "F-1", "G1", "G F", "G"])
  expect(schluessel(...Array(20).fill(72), 30)).toBe("G")
})
