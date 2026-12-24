// Lichteffekte: Welche Pads leuchten wann, wie hell und in welcher Farbe? Dazu die Grenze gegen Blitzen und die Lesbarkeit.
import { describe, expect, it } from "vitest"
import { seededRandom } from "../../core/random"
import { TRACK_COLORS } from "../facts"
import { DARK, GREEN, PADS, RED, rowOf } from "./deviceModel"
import { addHit, DARKNESS, EFFECT_MS, EFFECTS, FLASH_MS, isOver, lightAt, lightColor, STRENGTH, type Field, type Hit, type Rgb } from "./lights"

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
    expect([26, 28, 19, 35].map((pad) => beginn(f, pad))).toEqual([55, 55, 55, 55])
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
    expect([3, 11, 19, 27, 59].map((pad) => beginn(f, pad))).toEqual([null, 0, 55, 110, 330])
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
    expect([lightAt(f[1], 120)!.color, lightAt(f[62], 120)!.color, lightAt(f[7], 480)!.color]).toEqual([ROT, BLAU, [127.5, 0, 127.5]])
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
  const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb
  const ueber = (oben: Rgb, unten: Rgb, a: number) => oben.map((v, i) => v * a + unten[i] * (1 - a)) as unknown as Rgb
  const leucht = (c: Rgb) => { const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const kontrast = (a: Rgb, b: Rgb) => { const [x, y] = [leucht(a), leucht(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
  const FARBEN = [...TRACK_COLORS, GREEN, RED, "#3f7dff", "#b45cff", "#ffd23f"]
  it("die Schrift behält auf jedem Pad bei vollem Licht genug Kontrast", () => {
    let [dunkel, hellstes] = [99, 99]
    for (const licht of [...FARBEN, null].map(lightColor)) {
      dunkel = Math.min(dunkel, kontrast(rgb("#e3e7ee"), ueber(licht, rgb(DARK), STRENGTH.weak)))
      for (const farbe of FARBEN) {
        dunkel = Math.min(dunkel, kontrast(rgb("#eef2f8"), ueber(licht, ueber(rgb(farbe), rgb(DARK), 0.32), STRENGTH.weak)))
        hellstes = Math.min(hellstes, kontrast(rgb("#0b0c0e"), ueber(licht, rgb(farbe), STRENGTH.full)))
      }
    }
    console.log("Kontrast helle Schrift", dunkel.toFixed(2), "dunkle Schrift", hellstes.toFixed(2))
    expect(dunkel).toBeGreaterThan(4)
    expect(hellstes).toBeGreaterThan(4.5)
  })
  it("das Licht ist auch auf einem Pad derselben Farbe zu sehen", () => {
    for (const farbe of FARBEN) expect(kontrast(ueber(lightColor(farbe), rgb(farbe), STRENGTH.full), rgb(farbe)), farbe).toBeGreaterThan(1.1)
  })
})
