// MusicXML → Song: was unser eigener Schreiber nicht erzeugt, andere Notenprogramme aber schon.
import { describe, expect, it } from "vitest"
import { MusicXmlError } from "./errors"
import { reportLines } from "./report"
import { note, notesOf, part, read, rest, score } from "./song.test.helper"

const starts = (...measures: string[]) => notesOf(...measures).map(([at, , pitch]) => [at / 480, pitch])
const BACK = '<barline><repeat direction="backward"/></barline>', house = (n: string, type = "start") => `<barline><ending number="${n}" type="${type}"/></barline>`
const code = (run: () => unknown) => { try { run() } catch (e) { return e instanceof MusicXmlError ? e.code : e } }

describe("Noten", () => {
  it("Akkord, zweite Stimme mit backup und forward", () => {
    expect(notesOf(`${note("C", 4, 4)}${note("E", 4, 4, "").replace("<note>", "<note><chord/>")}${note("D", 4, 12)}<backup><duration>16</duration></backup><forward><duration>8</duration></forward>${note("C", 3, 8)}`))
      .toEqual([[0, 480, 60, 90], [0, 480, 64, 90], [480, 1440, 62, 90], [960, 960, 48, 90]])
  })
  it("Haltebögen über Taktstriche werden eine Note, auch mit gezeichnetem Bogen allein, offene stehen im Bericht", () => {
    expect(notesOf(note("C", 4, 16, '<tie type="start"/>'), note("C", 4, 16, '<tie type="stop"/><tie type="start"/>'), note("C", 4, 4, '<notations><tied type="stop"/></notations>') + rest(12))).toEqual([[0, 4320, 60, 90]])
    const { report, song } = read(score(part([note("C", 4, 4, '<tie type="start"/>') + rest(4) + note("C", 4, 8)]))); expect([report.changed.open_ties, Object.values(song.patterns)[0].notes.length]).toEqual([1, 2])
  })
  it("derselbe Ton in zwei Stimmen: gleich gehalten wird er eine Note, versetzt gehalten bleiben beide", () => {
    const an = '<tie type="start"/>', aus = '<tie type="stop"/>', zurueck = "<backup><duration>16</duration></backup>"
    expect(notesOf(note("C", 4, 16, an) + zurueck + note("C", 4, 16, an), note("C", 4, 16, aus) + zurueck + note("C", 4, 8, aus) + rest(8))).toEqual([[0, 3840, 60, 90]])
    expect(notesOf(note("C", 4, 8, an) + note("C", 4, 8, aus) + zurueck + rest(4) + note("C", 4, 8, an) + note("C", 4, 4, aus))).toEqual([[0, 1920, 60, 90], [480, 1440, 60, 90]])
  })
  it("Triolen und Quintolen runden ohne Lücken, Transponieren samt Oktave", () => {
    const teile = (n: number, d: number) => `<attributes><divisions>${d}</divisions></attributes>${note("C", 4, 1).repeat(n)}`
    expect(notesOf(teile(3, 3)).map((n) => n.slice(0, 2))).toEqual([[0, 160], [160, 160], [320, 160]])
    const sieben = notesOf(teile(7, 7)); sieben.forEach(([at, length], i) => expect(at + length).toBe(sieben[i + 1]?.[0] ?? 480))
    expect(starts(`<attributes><divisions>4</divisions><transpose><chromatic>-2</chromatic><octave-change>-1</octave-change></transpose></attributes>${note("C", 5, 16)}`)).toEqual([[0, 58]])
  })
  it("Lautstärke aus Zeichen und Prozenten, Vorschlagsnoten, Vierteltöne und Liedtext stehen im Bericht", () => {
    const forte = "<direction><direction-type><dynamics><ff/></dynamics></direction-type></direction>", { song, report } = read(score(part([
      `${note("C", 4, 4)}${forte}${note("D", 4, 4, "<lyric><text>la</text></lyric>")}${note("D", 5, 0, "").replace("<note>", "<note><grace/>").replace("<duration>0</duration>", "")}${note("E", 4, 4).replace("<note>", '<note dynamics="50">')}${note("F", 4, 4, "", 0.5)}`,
    ])))
    expect(Object.values(song.patterns)[0].notes.map((n) => n[3])).toEqual([90, 112, 45, 112]); expect(report.omitted).toEqual({ grace: 1, lyrics: 1, microtones: 1 })
    expect(reportLines(report, "de").join("\n")).toContain("Vorschlagsnoten"); expect(reportLines(report, "en").join("\n")).toContain("grace notes")
  })
})

describe("Aufbau", () => {
  it("Auftakt: der zweite Takt beginnt nach einem Viertel, dort beginnt die Taktart neu", () => {
    const { song, report } = read(score(part([`<measure number="0" implicit="yes"><attributes><divisions>4</divisions><time><beats>3</beats><beat-type>4</beat-type></time></attributes>${note("G", 4, 4)}</measure>`, note("C", 5, 12), note("D", 5, 12)])))
    expect([Object.values(song.patterns)[0].notes.map((n) => n[0]), song.signature_map, report.changed]).toEqual([[0, 480, 1920], [{ tick: 0, num: 3, den: 4 }, { tick: 480, num: 3, den: 4 }], {}])
  })
  it("Wiederholung, Häuser, dreimal, einzelnes Haus", () => {
    const [a, b, c, d] = ["C", "D", "E", "F"].map((x) => note(x, 4, 16)), folge = (...m: string[]) => starts(...m).map(([, p]) => "C.D.EF"[p - 60]).join("")
    expect(folge(a, b + BACK, c)).toBe("CDCDE"); expect(folge(a, '<barline><repeat direction="forward"/></barline>' + b, c + BACK, d)).toBe("CDEDEF")
    expect(folge(a, house("1") + b + BACK, house("2") + c + house("2", "stop"), d)).toBe("CDCEF"); expect(folge(a + '<barline><repeat direction="backward" times="3"/></barline>', b)).toBe("CCCD")
    expect(folge(a, house("1,2") + b + BACK, house("3") + c + house("3", "stop"), d)).toBe("CDCDCEF"); expect(folge(a, house("1") + b + house("1", "stop") + BACK, c)).toBe("CDCE")
  })
  it("nach dem Rücksprung gilt wieder das Tempo von dort, nicht das Ritardando am Ende", () => {
    const tempo = (n: number) => `<sound tempo="${n}"/>`, { song } = read(score(part([note("C", 4, 16).replace("<note>", `${tempo(120)}<note>`), note("D", 4, 16), tempo(60) + note("E", 4, 16) + BACK, note("F", 4, 16)])))
    expect(song.tempo_map.map((t) => [t.tick / 1920, t.bpm])).toEqual([[0, 120], [2, 60], [3, 120], [5, 60]])
  })
  it("Akkorde klingend, Tonart klingend, Proben-Marken werden Abschnitte, Tempo aus dem Metronom", () => {
    const harmony = (step: string, kind: string, more = "") => `<harmony><root><root-step>${step}</root-step></root><kind>${kind}</kind>${more}</harmony>`, marke = (x: string) => `<direction><direction-type><rehearsal>${x}</rehearsal></direction-type></direction>`
    const { song, report } = read(score(part([
      `<attributes><divisions>4</divisions><key><fifths>2</fifths></key><transpose><chromatic>-2</chromatic></transpose></attributes><direction><direction-type><metronome><beat-unit>quarter</beat-unit><beat-unit-dot/><per-minute>ca. 60</per-minute></metronome></direction-type></direction>${marke("A")}${harmony("D", "minor", "<bass><bass-step>A</bass-step></bass>")}${note("D", 5, 16)}`,
      marke("B") + harmony("C", "half-diminished") + harmony("constructor", "major") + note("D", 5, 16),
    ])))
    expect([song.key, song.chords, song.bpm, song.sections.map((s) => [s.name, s.tick_start, s.tick_end])]).toEqual(["C major", [{ tick: 0, name: "Cm/G" }], 90, [["A", 0, 1920], ["B", 1920, 3840]]]); expect(report.omitted).toEqual({ chord_names: 2 })
  })
  it("Schlagzeug nach Klang und nach Linie, zwei Spuren, Pausenstimme bleibt leer", () => {
    const schlag = (step: string, octave: number, id = "") => `<note><unpitched><display-step>${step}</display-step><display-octave>${octave}</display-octave></unpitched><duration>4</duration>${id && `<instrument id="${id}"/>`}</note>`
    const { song, report } = read(score(part([schlag("E", 4, "X1") + schlag("C", 5) + schlag("constructor", 5)], "P1") + part([rest(16)], "P2"), '<score-part id="P1"><part-name>Kit</part-name><midi-instrument id="X1"><midi-channel>10</midi-channel><midi-unpitched>57</midi-unpitched></midi-instrument><midi-instrument id="X2"><midi-unpitched>37</midi-unpitched></midi-instrument></score-part><score-part id="P2"><part-name>Geige</part-name><midi-instrument id="Y"><midi-bank>2</midi-bank><midi-program>41</midi-program></midi-instrument></score-part>'))
    expect(song.tracks.map((t) => t.kind === "midi" && [t.name, t.instrument.drums, t.instrument.bank, t.instrument.program, t.parts.length])).toEqual([["Kit", true, 0, 0, 1], ["Geige", false, 128, 40, 0]])
    expect([song.patterns.p1.kind, song.patterns.p1.notes.map((n) => n[2]), report.omitted]).toEqual(["drums", [56, 38], { unpitched: 1 }])
  })
})

describe("Fremdtext und Fehler", () => {
  it("Titel, Namen und Urheber sind bereinigt und gekürzt, sonst gilt der Dateiname", () => {
    const { song, report } = read(score(part([note("C", 4, 16)]), `<score-part id="P1"><part-name>${"x".repeat(300)}</part-name></score-part>`, "<work><work-title>&lt;b&gt;A\u202e\n  B</work-title></work><identification><rights>© ich</rights></identification>"))
    expect([song.title, song.tracks[0].name.length, song.score.copyright, report.changed.shortened]).toEqual(["<b>A B", 120, "© ich", 1]); expect(read(score(part([note("C", 4, 16)])), "Mein Lied.mxl").song.title).toBe("Mein Lied")
  })
  it("ohne Noten, taktweise, zu viele Stimmen, zu viele Wiederholungen, unlesbare Tonhöhen", () => {
    expect(code(() => read(score(part([rest(16)]))))).toBe("no_notes"); expect(code(() => read(score(Array.from({ length: 65 }, (_, i) => part([rest(16)], `P${i}`)).join(""))))).toBe("too_many_tracks")
    expect(code(() => read(score(part([note("C", 4, 16) + '<barline><repeat direction="backward" times="1000"/></barline>', ...Array.from({ length: 11 }, () => note("C", 4, 16) + '<barline><repeat direction="backward" times="1000"/></barline>')]))))).toBe("too_many_repeats")
    expect(code(() => read(score(part([note("constructor", 4, 16) + note("H", 4, 16)]))))).toBe("no_notes"); expect(code(() => read(score(part([note("C", 4, 16).replace("16", "viel")]))))).toBe("damaged")
  })
})
