// MIDI-Dateien lesen und in einen Song umwandeln (B1, B3, B8). Alle Dateien entstehen hier im Test.
import { describe, expect, it } from "vitest"
import type { MidiTrack } from "../types"
import { MidiImportError, midiErrorText } from "./errors"
import { readMidi } from "./read"
import { reportLines } from "./report"
import { checkStructure } from "./structure"
import { cc, meta, note, off, on, program, smf, takt, tempo, text, textLatin1, track } from "./testfile"
import { midiToSong } from "./toSong"

const lesen = async (data: ArrayBuffer, name = "Mein Lied.mid") => midiToSong(await readMidi(data, name))
const einzeln = (...ev: Parameters<typeof track>[0]) => lesen(smf(1, 480, [track(ev)]))
const spur = (r: Awaited<ReturnType<typeof lesen>>, i = 0) => {
  const t = r.song.tracks[i] as MidiTrack
  return { ...t, pattern: r.song.patterns[t.parts[0].pattern_id] }
}

describe("Typ 1", () => {
  const datei = () => smf(1, 480, [
    track([text(0, 3, "Testlied"), textLatin1(0, 2, "Copyright ©2026 Müller"), tempo(0, 500_000), tempo(1920, 600_000),
      takt(0, 4, 2), takt(3840, 3, 2), meta(0, 0x59, [0xff, 1]), text(0, 6, "Strophe"), text(3840, 6, "Refrain")]),
    track([text(0, 3, "Flöte"), program(0, 0, 73), cc(0, 0, 7, 90), [240, 0xe0, 0, 64], [250, 0xd0, 33],
      ...note(0, 480, 0, 72, 101), ...note(480, 240, 0, 74), program(480, 0, 75)]),
    track([text(0, 3, "Beat"), ...note(0, 10, 9, 36), ...note(5000, 10, 9, 38)]),
  ])

  it("übernimmt Noten, Regler, Tonhöhenrad, Kanaldruck und Instrumentwechsel", async () => {
    const r = await lesen(datei())
    const f = spur(r)
    expect(f).toMatchObject({ kind: "midi", name: "Flöte", instrument: { soundfont: "builtin", program: 73, bank: 0, drums: false } })
    expect(f.pattern.notes).toEqual([[0, 480, 72, 101], [480, 240, 74, 100]])
    expect(f.pattern.events).toEqual([[0, "cc", 7, 90], [240, "bend", 8192], [250, "pressure", 33], [480, "program", 75]])
    expect(spur(r, 1)).toMatchObject({ name: "Beat", role: "drums", instrument: { drums: true }, pattern: { kind: "drums" } })
    expect(r.report).toMatchObject({ tracks: 2, notes: 4, omitted: {}, changed: {} })
  })

  it("übernimmt Titel, Tempo, Takt, Tonart, Marken und Urheberhinweis", async () => {
    const { song, report } = await lesen(datei())
    expect(song).toMatchObject({ title: "Testlied", bpm: 120, time_signature: "4/4", key: "D minor", ppq: 480 })
    expect(song.tempo_map).toEqual([{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 100 }])
    expect(song.signature_map).toEqual([{ tick: 0, num: 4, den: 4 }, { tick: 3840, num: 3, den: 4 }])
    expect(song.sections.map((s) => [s.name, s.tick_start, s.tick_end])).toEqual([["Strophe", 0, 3840], ["Refrain", 3840, 5280]])
    expect(song.score).toMatchObject({ ref: null, format: "midi", file_name: "Mein Lied.mid", copyright: "Copyright ©2026 Müller" })
    expect(report.copyright).toBe("Copyright ©2026 Müller")
    expect(reportLines(report, "de").join("\n")).toContain("Copyright ©2026 Müller")
  })

  it("legt je Spur einen Block an, bis zum nächsten Taktstrich", async () => {
    const r = await lesen(datei())
    expect(spur(r).pattern.length).toBe(1920)
    expect(spur(r).parts).toEqual([{ id: "b1", pattern_id: "p1", tick_start: 0, length: 1920, offset: 0, mute: false }])
    expect(spur(r, 1).pattern.length).toBe(3840 + 1440)     // 3/4 ab Tick 3840
  })
})

describe("Typ 0 und .kar", () => {
  it("verteilt Typ 0 nach Kanälen auf Spuren", async () => {
    const r = await lesen(smf(0, 480, [track([text(0, 3, "Alles in einem"), program(0, 0, 0), program(0, 1, 33),
      ...note(0, 100, 0, 60), ...note(0, 100, 1, 40), ...note(0, 100, 9, 36)])]))
    expect(r.song.title).toBe("Alles in einem")
    expect(r.song.tracks.map((t) => t.name)).toEqual(["Acoustic Grand Piano", "Electric Bass (finger)", "Drums"])
    expect([0, 1, 2].map((i) => spur(r, i).pattern.notes[0][2])).toEqual([60, 40, 36])
  })

  it("liest Karaoke: Titel und Silben mit Zeit", async () => {
    const r = await lesen(smf(1, 480, [
      track([text(0, 1, "@KMIDI KARAOKE FILE"), text(0, 1, "@TMein Titel")]),
      track([text(0, 3, "Words"), text(0, 1, "@LGERM"), text(480, 1, "\\Hal"), text(720, 1, "lo ")]),
      track(note(480, 240, 3, 60)),
    ]), "lied.kar")
    expect(r.song.title).toBe("Mein Titel")
    expect(r.song.score.texts).toEqual(expect.arrayContaining([[480, "text", "\\Hal"], [720, "text", "lo "], [0, "name", "Words"]]))
  })

  it("behält Liedtexte samt Zeilenumbruch", async () => {
    const r = await einzeln(...note(0, 9, 0, 60), text(0, 5, "La"), text(5, 5, "la\r"), text(9, 7, "Vorhang"))
    expect(r.song.score.texts).toEqual([[0, "lyric", "La"], [5, "lyric", "la\n"], [9, "cue", "Vorhang"]])
  })
})

describe("Kanäle", () => {
  it("zwei Spuren auf einem Kanal, nur eine setzt Instrument und Regler: beide bekommen sie", async () => {
    const r = await lesen(smf(1, 480, [track([program(0, 0, 40), cc(0, 0, 0, 8), program(0, 0, 41), cc(0, 0, 64, 127), ...note(0, 9, 0, 60)]),
      track(note(0, 9, 0, 48))]))
    for (const i of [0, 1]) {
      expect(spur(r, i).instrument).toMatchObject({ program: 41, bank: 8 })
      expect(spur(r, i).pattern.events).toEqual([[0, "cc", 64, 127]])
    }
  })

  it("Spur ohne Noten wird keine Spur, ihre Regler gelten trotzdem", async () => {
    const r = await lesen(smf(1, 480, [track([program(0, 2, 19), cc(0, 2, 10, 20)]), track(note(0, 9, 2, 60))]))
    expect(r.song.tracks).toHaveLength(1)
    expect(spur(r)).toMatchObject({ instrument: { program: 19 }, pattern: { events: [[0, "cc", 10, 20]] } })
  })

  it("gleicher Kanal auf zwei Ports bleibt getrennt", async () => {
    const r = await lesen(smf(1, 480, [track([meta(0, 0x21, [0]), program(0, 0, 1), ...note(0, 9, 0, 60)]),
      track([meta(0, 0x21, [1]), program(0, 0, 2), ...note(0, 9, 0, 60)])]))
    expect([spur(r).instrument.program, spur(r, 1).instrument.program]).toEqual([1, 2])
  })

  it("Bankwahl gilt erst mit dem nächsten Instrumentwechsel", async () => {
    const r = await einzeln(cc(0, 0, 0, 1), cc(0, 0, 32, 2), program(0, 0, 5), cc(5, 0, 0, 3), ...note(10, 9, 0, 60), program(50, 0, 6))
    expect(spur(r).instrument).toMatchObject({ program: 5, bank: 1 + 2 * 128 })
    expect(spur(r).pattern.events).toEqual([[5, "cc", 0, 3], [50, "program", 6]])
  })
})

describe("Noten", () => {
  it("überlappend gleiche Tonhöhe: in der Reihenfolge des Anschlags schließen", async () => {
    const r = await einzeln(on(0, 0, 60, 90), on(100, 0, 60, 80), off(200, 0, 60), off(400, 0, 60))
    expect(spur(r).pattern.notes).toEqual([[0, 200, 60, 90], [100, 300, 60, 80]])
  })

  it("Anschlag 0 beendet, Dauer mindestens 1, ohne Ende bis zum Spurende", async () => {
    const r = await lesen(smf(1, 480, [track([on(0, 0, 60), on(50, 0, 60, 0), on(60, 0, 61), off(60, 0, 61), on(70, 0, 62)], 1000)]))
    expect(spur(r).pattern.notes).toEqual([[0, 50, 60, 100], [60, 1, 61, 100], [70, 930, 62, 100]])
    expect(r.report.changed).toEqual({ unfinished: 1 })
  })

  it.each([[96, 24, 120], [384, 96, 120], [960, 240, 120], [120, 30, 120]])("rechnet Auflösung %i um", async (ppq, tick, soll) => {
    const r = await lesen(smf(1, ppq, [track([...note(tick, tick, 0, 60), tempo(tick, 400_000)])]))
    expect(spur(r).pattern.notes).toEqual([[soll, soll, 60, 100]])
    expect(r.song.tempo_map).toEqual([{ tick: 0, bpm: 120 }, { tick: soll, bpm: 150 }])
    expect(r.report.changed).toEqual({})
  })

  it("nennt gerundete Notenzeiten", async () => {
    const r = await lesen(smf(1, 960, [track([...note(1, 100, 0, 60), ...note(200, 100, 0, 60)])]))
    expect(r.report.changed).toEqual({ rounded: 1 })
  })
})

describe("Fremdtext", () => {
  it("HTML bleibt Text, Steuerzeichen und Überlänge verschwinden", async () => {
    const r = await einzeln(text(0, 3, `<img src=x onerror=alert(1)>\u0000\u0007${"😀".repeat(200)}`), ...note(0, 9, 0, 60))
    const name = spur(r).name
    expect(name.startsWith("<img src=x onerror=alert(1)>😀")).toBe(true)
    expect([...name]).toHaveLength(120)
    expect(encodeURIComponent(name)).toContain("%F0%9F%98%80")     // wirft bei halben Zeichen
    expect(r.report.changed).toEqual({ shortened: 1 })
  })

  it("Name aus dem Text der Spur, wenn der Spurname fehlt", async () => {
    expect(spur(await einzeln(text(0, 1, "Flute/Piccolo"), ...note(0, 9, 0, 60))).name).toBe("Flute/Piccolo")
  })

  it("begrenzt die Texte und sagt es", async () => {
    const r = await einzeln(...note(0, 9, 0, 60), ...Array.from({ length: 5003 }, (_, i) => text(i, 5, "la")))
    expect(r.song.score.texts).toHaveLength(5000)
    expect(r.report.omitted).toEqual({ texts: 3 })
  })
})

describe("Bericht", () => {
  it("nennt Ausgelassenes nach Art, auf Deutsch und Englisch", async () => {
    const r = await einzeln([0, 0xf0, 3, 1, 2, 0xf7], [0, 0xa0, 60, 5], [1, 0xa0, 60, 6], meta(0, 0x7f, [1]), cc(0, 5, 7, 1),
      on(0, 0, 60), off(9, 0, 60, 80), tempo(3, 0), meta(0, 0x59, [0, 0]), meta(5, 0x59, [1, 0]))
    expect(r.report.omitted).toEqual({ sysex: 1, poly_pressure: 2, other: 2, silent_channel: 1, release_velocity: 1, key_changes: 1 })
    const de = reportLines(r.report, "de").join("\n")
    expect(de).toContain("1 Spur, 1 Note")
    expect(de).toContain("SysEx")
    expect(reportLines(r.report, "en").join("\n")).toContain("SysEx")
  })
})

const fehler = async (data: ArrayBuffer) => {
  const e = await lesen(data).then(() => null, (x: unknown) => x)
  expect(e).toBeInstanceOf(MidiImportError)
  for (const l of ["de", "en"]) expect(midiErrorText(e, l).length).toBeGreaterThan(15)
  return (e as MidiImportError).code
}
const bytes = (b: ArrayBuffer) => new Uint8Array(b)

describe("kaputte Dateien", () => {
  const gut = () => smf(1, 480, [track([program(0, 0, 1), ...note(0, 100, 0, 60), ...note(200, 100, 0, 62)])])

  it("leer, fremd und Zufall", async () => {
    expect(await fehler(new ArrayBuffer(0))).toBe("empty")
    expect(await fehler(new TextEncoder().encode("<html>Anmeldung</html>").buffer as ArrayBuffer)).toBe("not_midi")
    expect(await fehler(bytes(gut()).slice(0, 10).buffer)).toBe("damaged")
  })

  it("abgeschnitten an jeder Stelle: immer eine Meldung, nie ein halber Song", async () => {
    const b = bytes(gut())
    for (let n = 14; n < b.length; n++) expect(await fehler(b.slice(0, n).buffer), `nach ${n} Byte`).toBe("damaged")
  })

  it.each([
    ["Riesen-Spurlänge", (b: Uint8Array) => b.set([0xff, 0xff, 0xff, 0xf0], 18)],
    ["Note über 127", (b: Uint8Array) => b.set([0x90, 200], b.indexOf(0x90))],
    ["kein Statusbyte", (b: Uint8Array) => b.set([0x10], 23)],
    ["mehr Spuren angekündigt", (b: Uint8Array) => b.set([9], 11)],
  ])("%s", async (_, kaputt) => {
    const b = bytes(gut())
    kaputt(b)
    expect(await fehler(b.buffer as ArrayBuffer)).toBe("damaged")
  })

  it("Meta-Ereignis mit Riesenlänge oder Note als Meta-Typ", async () => {
    expect(await fehler(smf(1, 480, [[0, 0xff, 1, 0xff, 0xff, 0xff, 0x7f, 65]]))).toBe("damaged")
    expect(await fehler(smf(1, 480, [[0, 0xff, 0x90, 2, 60, 100, 0, 0xff, 0x2f, 0]]))).toBe("damaged")
  })

  it("nicht unterstützt: SMPTE, Typ 2, ohne Noten", async () => {
    expect(await fehler(smf(1, 0xe728, [track(note(0, 9, 0, 60))]))).toBe("smpte")
    expect(await fehler(smf(2, 480, [track(note(0, 9, 0, 60))]))).toBe("type2")
    expect(await fehler(smf(1, 480, [track([text(0, 3, "leer")])]))).toBe("no_notes")
    expect(await fehler(smf(1, 1, [track(note(200_000_000, 9, 0, 60))]))).toBe("too_long")
  })

  it("Grenzen: 64 Spuren gehen, 65 nicht, und die Meldung nennt die Zahl", async () => {
    const viele = (n: number) => smf(1, 480, Array.from({ length: n }, () => track(note(0, 9, 0, 60))))
    expect((await lesen(viele(64))).song.tracks).toHaveLength(64)
    const e = await lesen(viele(65)).catch((x: unknown) => x)
    expect(midiErrorText(e, "de")).toContain("65 Spuren")
    expect(midiErrorText(e, "de")).toContain("höchstens 64")
  })

  it("zu viele Noten und Ereignisse", async () => {
    const noten = track(Array.from({ length: 100_001 }, (_, i) => on(i, 0, 60)))
    expect(midiErrorText(await lesen(smf(1, 480, [noten])).catch((x: unknown) => x), "de")).toContain("100.001 Noten")
    const regler = track([...note(0, 9, 0, 60), ...Array.from({ length: 200_001 }, (_, i) => cc(i, 0, 1, 1))])
    expect(midiErrorText(await lesen(smf(1, 480, [regler])).catch((x: unknown) => x), "de")).toContain("200.001 Ereignisse")
  })
})

describe("sehr große Dateien: abgelehnt, bevor die Bibliothek sie liest", () => {
  const code = (data: ArrayBuffer) => {
    try { checkStructure(data) } catch (e) { return (e as MidiImportError).code }
    return "ok"
  }
  it("256 Spuren gehen, 257 nicht", () => {
    const empty = track([])
    expect(code(smf(1, 480, Array.from({ length: 256 }, () => empty)))).toBe("ok")
    expect(code(smf(1, 480, Array.from({ length: 257 }, () => empty)))).toBe("too_complex")
  })
  it("zählt die Ereignisse aller Spuren zusammen", () => {
    // Laufender Status: je Ereignis 3 Byte. Mit dem Spurende sind es je Spur 300.000.
    const half = [0, 0xb0, 7, 1, ...Array.from({ length: 299_998 }, () => [0, 7, 1]).flat(), 0, 0xff, 0x2f, 0]
    expect(code(smf(1, 480, [half, half]))).toBe("ok")
    expect(code(smf(1, 480, [half, half, track([])]))).toBe("too_complex")
  })
})
