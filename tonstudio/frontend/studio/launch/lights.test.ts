// Lichteffekte: Welche Pads leuchten wann, wie hell und in welcher Farbe? Dazu die Grenze gegen Blitzen und die Lesbarkeit.
import { describe, expect, it } from "vitest"
import { seededRandom } from "../../core/random"
import { TRACK_COLORS } from "../facts"
import { DARK, GREEN, PADS, RED, rowOf } from "./deviceModel"
import { addHit, DARKNESS, EFFECT_MS, EFFECTS, FLASH_MS, isOver, lightAt, lightOn, luminance, rgbOf, rimOn, STRENGTH, type Field, type Hit, type Rgb } from "./lights"

const ROT: Rgb = [255, 0, 0], BLAU: Rgb = [0, 0, 255]
const schlag = (effect: Hit["effect"], pad = 27, more: Partial<Hit> = {}): Hit => ({ effect, pad, color: ROT, time: 0, seed: 1, ...more })
const feld = (...hits: Hit[]) => hits.reduce(addHit, DARKNESS)
/** Pads, die zu dieser Zeit leuchten */
const hell = (f: Field, time: number) => PADS.filter((pad) => lightAt(f[pad], time) !== null)
const beginn = (f: Field, pad: number) => f[pad][0]?.start ?? null

describe("Effekte", () => {
  it("Welle: ein Ring vom Pad nach außen, er wird schwächer und trifft jedes Pad", () => {
    const f = feld(schlag("wave"))
    expect(hell(f, 30)).toEqual([27])
    expect([26, 28, 19, 35].map((pad) => beginn(f, pad))).toEqual([70, 70, 70, 70])
    expect(hell(f, 600)).not.toContain(27)
    expect(PADS.every((pad) => f[pad].length === 1)).toBe(true)
    expect(f[63][0].peak).toBeLessThan(f[28][0].peak)
  })
  it("Kreuz: nur Zeile und Spalte", () => {
    const f = feld(schlag("cross", 18))
    expect(PADS.filter((pad) => f[pad].length > 0)).toEqual(PADS.filter((pad) => rowOf(pad) === 2 || pad % 8 === 2))
  })
  it("Regen: fällt nach unten, auch vom untersten Pad aus ist er zu sehen", () => {
    const f = feld(schlag("rain", 11))
    expect([3, 11, 19, 27, 59].map((pad) => beginn(f, pad))).toEqual([null, 0, 70, 140, 420])
    for (const spalte of [1, 2, 4, 5]) for (let zeile = 1; zeile < 8; zeile++) expect(beginn(f, zeile * 8 + spalte)! > beginn(f, zeile * 8 - 8 + spalte)!).toBe(true)
    expect(feld(schlag("rain", 59)).filter((x) => x.length > 0).length).toBeGreaterThan(20)
  })
  it("Ein neuer Anschlag leuchtet an seinem Pad sofort, auch wenn dorthin noch ein alter Ring unterwegs ist", () => {
    const f = feld(schlag("wave", 0), schlag("wave", 63, { time: 100, color: BLAU }))
    expect(f[63]).toEqual([{ start: 100, peak: 1, color: BLAU }])
  })
  it("Funken: derselbe Startwert ergibt dieselben, ein anderer andere", () => {
    expect(feld(schlag("sparks"))).toEqual(feld(schlag("sparks")))
    expect(feld(schlag("sparks", 27, { seed: 2 }))).not.toEqual(feld(schlag("sparks")))
    expect([feld(schlag("sparks")).filter((x) => x.length > 0).length, beginn(feld(schlag("sparks")), 27)]).toEqual([15, 0])
  })
  it("Takt-Puls: das ganze Feld zugleich, einmal", () => {
    const f = feld(schlag("pulse"))
    expect([hell(f, 100).length, hell(f, FLASH_MS).length]).toEqual([64, 0])
  })
  it("jeder endet nach höchstens einer Sekunde, von jedem Pad aus", () => {
    for (const effect of [...EFFECTS, "pulse"] as const) for (const pad of PADS) expect(isOver(feld(schlag(effect, pad, { seed: pad })), EFFECT_MS), `${effect} ${pad}`).toBe(true)
  })
  it("zwei Anschläge überlagern sich: Beide Ringe laufen, wo sie sich treffen, mischt sich die Farbe", () => {
    const f = feld(schlag("wave", 0), schlag("wave", 63, { color: BLAU }))
    expect([lightAt(f[1], 120)!.color, lightAt(f[62], 120)!.color, lightAt(f[7], 590)!.color]).toEqual([ROT, BLAU, [127.5, 0, 127.5]])
  })
})

describe("Sicherheit", () => {
  /** Zeitpunkte, zu denen ein Pad beginnt, heller oder dunkler zu werden */
  function wechsel(kurve: number[], schritt: number): number[] {
    const out: number[] = []
    let richtung = 0
    kurve.forEach((wert, i) => {
      const neu = i === 0 ? 0 : Math.sign(Math.round((wert - kurve[i - 1]) * 1e9))
      if (neu !== 0 && neu !== richtung) out.push((i - 1) * schritt)
      if (neu !== 0) richtung = neu
    })
    return out
  }
  it("Dauerfeuer aus allen Effekten und Pulsen: nie mehr als drei Wechsel je Sekunde an einem Pad", () => {
    for (let nr = 1; nr <= 12; nr++) {
      const zufall = seededRandom(nr), arten = [...EFFECTS, "pulse"] as const, dauer = 5000, schritt = 5
      let f = DARKNESS, naechster = 0
      const kurven: number[][] = PADS.map(() => [])
      for (let time = 0; time < dauer; time += schritt) {
        while (naechster <= time) {
          f = addHit(f, schlag(nr <= 5 ? arten[nr - 1] : arten[Math.floor(zufall() * 5)], Math.floor(zufall() * 64), { time: naechster, seed: time }))
          naechster += 20 + zufall() * (nr % 2 ? 60 : 400)
        }
        for (const pad of PADS) kurven[pad].push(lightAt(f[pad], time)?.level ?? 0)
      }
      for (const kurve of kurven) {
        const zeiten = wechsel(kurve, schritt)
        // Vier Wechsel müssen mindestens eine Sekunde brauchen, ein Messschritt Spielraum
        zeiten.forEach((t, i) => { if (i >= 3) expect(t - zeiten[i - 3], `Lauf ${nr}`).toBeGreaterThanOrEqual(1000 - 2 * schritt) })
      }
      expect(Math.max(...kurven.flat())).toBeGreaterThan(0.5)
    }
  })
  it("Altes sammelt sich nicht an", () => {
    let f = DARKNESS
    for (let i = 0; i < 2000; i++) f = addHit(f, schlag("wave", i % 64, { time: i * 50 }))
    expect(Math.max(...f.map((x) => x.length))).toBeLessThanOrEqual(3)
  })
})

describe("Lesbarkeit", () => {
  const ueber = (oben: Rgb, unten: Rgb, a: number) => oben.map((v, i) => v * a + unten[i] * (1 - a)) as unknown as Rgb
  const kontrast = (a: Rgb, b: Rgb) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
  const FARBEN = [...TRACK_COLORS, GREEN, RED, "#3f7dff", "#b45cff", "#ffd23f"]
  const LICHTER = [...FARBEN, null].map(rgbOf)
  const STUFEN = [0.1, 0.25, 0.5, 0.75, 1]
  it("die Schrift behält auf jedem Pad mindestens 4,5 : 1, oder so viel wie ohne Licht", () => {
    let [hell, dunkel] = [99, 99]
    for (const licht of LICHTER) for (const stufe of STUFEN) {
      const auf = (base: "full" | "weak", grund: Rgb) => ueber(lightOn(base, licht), grund, STRENGTH[base] * stufe)
      for (const [schrift, grund] of [["#e3e7ee", rgbOf(DARK)], ...FARBEN.map((f) => ["#eef2f8", ueber(rgbOf(f), rgbOf(DARK), 0.32)])] as [string, Rgb][]) {
        const mit = kontrast(rgbOf(schrift), auf("weak", grund))
        expect(mit).toBeGreaterThanOrEqual(Math.min(4.5, kontrast(rgbOf(schrift), grund)) - 0.01)
        hell = Math.min(hell, mit)
      }
      for (const farbe of FARBEN) dunkel = Math.min(dunkel, kontrast(rgbOf("#0b0c0e"), auf("full", rgbOf(farbe))))
    }
    console.log("Kontrast helle Schrift", hell.toFixed(2), "dunkle Schrift", dunkel.toFixed(2))
    expect(dunkel).toBeGreaterThan(4.5)
  })
  it("das Licht ist auf dunklen Pads deutlich zu sehen, auf hellen auch in derselben Farbe", () => {
    for (const licht of LICHTER) expect(kontrast(ueber(lightOn("weak", licht), rgbOf(DARK), STRENGTH.weak), rgbOf(DARK))).toBeGreaterThan(1.8)
    for (const farbe of FARBEN) expect(kontrast(ueber(lightOn("full", rgbOf(farbe)), rgbOf(farbe), STRENGTH.full), rgbOf(farbe)), farbe).toBeGreaterThan(1.25)
  })
})

describe("Lichtrand und Ring", () => {
  it("die Welle ist ein Ring: Ist sie drei Pads weiter, ist das gedrückte wieder dunkel", () => {
    const f = addHit(DARKNESS, { effect: "wave", pad: 27, color: [255, 0, 0], time: 0, seed: 1 })
    expect([27, 30].map((pad) => (lightAt(f[pad], 285)?.level ?? 0) > 0.5)).toEqual([false, true])
  })
  it("der Rand ist auf dunklen Pads in jeder Farbe deutlich heller als die Fläche", () => {
    for (const farbe of [...TRACK_COLORS, GREEN, RED, "#3f7dff", "#b45cff"]) expect(luminance(rimOn(rgbOf(farbe))), farbe).toBeGreaterThan(0.25)
  })
})
