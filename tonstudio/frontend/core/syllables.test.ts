import { describe, expect, it } from "vitest"
import { estimateLines, estimateSyllables, type SyllableLanguage } from "./syllables"

/** „Wort Zahl“, durch Strichpunkt getrennt */
const paare = (text: string) => text.trim().split(/\s*;\s*/).map((x): [string, number] => { const m = /^(.*) (\d+)$/s.exec(x)!; return [m[1], Number(m[2])] })
const daneben = (sprache: SyllableLanguage, text: string) => paare(text).flatMap(([wort, soll]) => { const ist = estimateSyllables(wort, sprache); return ist === soll ? [] : [`${wort}: ${ist} statt ${soll}`] })

describe("Silben, Deutsch", () => {
  it("Umlaute, Doppellaute, getrennte Selbstlaute", () => {
    expect(daneben("de", `Haus 1; Bäume 2; träumen 2; Feuer 2; Frauen 2; Eier 2; neue 2; Liebe 2; Über 2; Mädchen 2; schön 1; größer 2; Brücke 2; Häuser 2; Mai 1; See 1; Boot 1; Zoo 1; ruhig 2;
      Theater 3; Radio 3; Maria 3; Poet 2; zuerst 2; Quelle 2; bequem 2; Handy 2; Rhythmus 2; Café 2; schreien 2; Sonnenschein 3; Dunkelheit 3; Freiheit 2; Augenblick 3; Erinnerung 4; Himmel 2; ich 1`)).toEqual([])
  })
  it("ie mal eins, mal zwei, Vorsilben, Fremdwörter", () => {
    expect(daneben("de", `Melodie 3; Magie 2; Familie 4; Linie 3; Ferien 3; Italien 4; Melodien 4; Wien 1; schien 1; erschien 2; geehrt 2; beeilen 3; beenden 3; beurteilen 4; Beine 2; Beule 2; beide 2;
      Ideen 3; Museum 3; Nation 2; Emotionen 4; naiv 2; yeah 1; Baby 2; Beat 1; Sound 1; Tour 1`)).toEqual([])
  })
  it("Bindestriche, Apostrophe, Gedehntes, ohne Selbstlaut", () => {
    expect(daneben("de", `la-la-la 3; Ster-ne 2; E-Mail 2; Hip-Hop 2; U-Bahn 2; Rock-’n’-Roll 3; geht's 1; hab’ 1; ooooh 1; jaaaa 1; hm 1; psst 1; DJ 2; Him\u00admel 2; Tag – Nacht 2; u\u0308ber 2`)).toEqual([])
  })
  it("Zahlen, wie man sie liest", () => {
    expect(daneben("de", `0 1; 7 2; 12 1; 17 2; 21 4; 77 5; 99 4; 100 2; 101 3; 365 7; 1000 2; 1.000 2; 1999 8; 2024 7; 3,5 4; 007 4; 90er 3; 24.12. 5; 100 % 4; du & ich 3; 1234567 8`)).toEqual([])
  })
})

describe("Silben, Englisch", () => {
  it("stummes e, Endungen", () => {
    expect(daneben("en", `love 1; time 1; the 1; me 1; loved 1; walked 1; wanted 2; needed 2; played 1; cried 1; need 1; hundred 2; makes 1; roses 2; wishes 2; dances 2; changes 2; miles 1; table 2; little 2; people 2;
      lonely 2; hopeless 2; something 2; someone 2; somewhere 2; sometimes 2; lover 2; every 2; everything 3; everybody 4; everyone 3; anyone 3; tongue 1; unique 2`)).toEqual([])
  })
  it("Doppellaute und getrennte Selbstlaute", () => {
    expect(daneben("en", `heart 1; beautiful 3; dream 1; you 1; years 1; eyes 1; being 2; going 2; crying 2; playing 2; player 2; beyond 2; radio 3; piano 3; nation 2; special 2; usual 3; idea 3; quiet 2; queen 1; heaven 2;
      tonight 2; forever 3; rhythm 2; music 2; fly 1; baby 2`)).toEqual([])
  })
  it("Apostrophe, Bindestriche, Zahlen", () => {
    expect(daneben("en", `don't 1; can’t 1; didn't 2; wouldn’t 2; I'm 1; you're 1; rock'n'roll 3; na-na-na 3; TV 2; 7 2; 11 3; 17 3; 70 3; 100 3; 1,000 3; 1999 5; 1905 4; 2024 5; 3.5 3; 90s 2; 1 & 2 3`)).toEqual([])
  })
})

it("Marken, Leerzeilen und Satzzeichen zählen nicht, Hintergrundgesang schon", () => {
  expect(estimateLines("[Verse 1]\nHallo Welt (ooh)\n\n  \t\n---\n[leise] Hallo\r\n [Chorus] \r\n(Hallo)", "de")).toEqual([null, 4, null, null, null, 2, null, 2])
})
it("fremde Schrift und Emoji werfen nichts, ein langer Text bleibt schnell", () => {
  expect(estimateSyllables("🎵", "de")).toBeNull()
  expect(estimateSyllables("Привет", "en")).toBeGreaterThanOrEqual(1)
  for (const text of ["a".repeat(100_000), "ab'".repeat(33_000), "1.".repeat(50_000), "[".repeat(100_000), "bcd".repeat(33_000), "aeiou".repeat(20_000)]) {
    const von = performance.now()
    for (const sprache of ["de", "en"] as const) estimateLines(text, sprache)
    expect(performance.now() - von).toBeLessThan(500)
  }
})
