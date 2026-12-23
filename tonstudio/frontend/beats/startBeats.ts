// Mitgelieferte Start-Beats für den Beatcomputer: reine Daten und ihre Umrechnung in ein Pattern, keine Oberfläche.
//
// Alle Beats sind selbst gebaut, aus den allgemein bekannten Grundmustern ihres Stils. Keiner ist der Nachbau eines
// bestimmten Songs, und keiner stammt aus einer fremden MIDI-Datei.
//
// Je Zeile steht ein Instrument, je Zeichen ein Schritt. Leerzeichen trennen die Schläge, „|“ die Takte, beide zählen nicht:
//   .  nichts     g  Geisternote     s  leise     x  normal     X  laut     A  Akzent
import { PPQ } from "../core/time"
import type { Note, NoteExtra, Pattern } from "../types"

/** Anschlag je Zeichen. Bis 50 gilt ein Snare-Schlag als Geisternote, 127 als Akzent (siehe edit/beat.ts). */
const LEVELS: Readonly<Record<string, number>> = { g: 32, s: 60, x: 88, X: 108, A: 127 }

// Schlagzeug-Belegung nach GM
const KICK = 36
const RIM = 37
const SNARE = 38
const CLAP = 39
const LOW_TOM = 41
const HAT = 42
const PEDAL_HAT = 44
const OPEN_HAT = 46
const CRASH = 49
const RIDE = 51
const TAMBOURINE = 54

/** Instrument, Schritte, Zusätze je Schritt (ab 0 über alle Takte gezählt) */
type Row = readonly [pitch: number, hits: string, extras?: Readonly<Record<number, NoteExtra>>]

interface BeatData {
  style: string
  bpm: number
  num: number
  den: number
  /** Wie `Pattern.grid.swing`, fehlt er, ist der Beat gerade. Beats im Triolen-Raster brauchen keinen. */
  swing?: number
  rows: readonly Row[]
}

/** Swing, bei dem aus zwei Achteln genau eine Triole mit langem und kurzem Teil wird */
const TRIPLET = 2 / 3

export const BEATS = {
  // Gerade Achtel, Snare auf 2 und 4, treibende Bassdrum
  rock: {
    style: "Rock", bpm: 118, num: 4, den: 4,
    rows: [
      [HAT, "      X.x. X.x. X.x. X.x. | X.x. X.x. X.x. X..."],
      [OPEN_HAT, " .... .... .... .... | .... .... .... ..x."],
      [SNARE, "    .... A... .... A... | .... A... .... A..."],
      [KICK, "     X... .... X.x. .... | X... ..x. X... ...."],
    ],
  },
  // Snare und Händeklatschen zusammen, Bassdrum in der Folge 3 + 3 + 2, Schellenkranz dazwischen
  pop: {
    style: "Pop", bpm: 104, num: 4, den: 4,
    rows: [
      [HAT, "        x.s. x.s. x.s. x.s. | x.s. x.s. x.s. x.ss"],
      [TAMBOURINE, " ..s. ..s. ..s. ..s. | ..s. ..s. ..s. ..s."],
      [SNARE, "      .... X... .... X... | .... X... .... X..."],
      [CLAP, "       .... x... .... x... | .... x... .... x..."],
      [KICK, "       X..x ..x. X... .... | X..x ..x. X... ..x."],
    ],
  },
  // Bassdrum auf jedem Viertel, offene Hi-Hat genau dazwischen, Klatschen auf 2 und 4
  house: {
    style: "Disco/House", bpm: 122, num: 4, den: 4, swing: 0.15,
    rows: [
      [HAT, "      ss.s ss.s ss.s ss.s"],
      [OPEN_HAT, " ..X. ..X. ..X. ..X."],
      [CLAP, "     .... X... .... X..."],
      [SNARE, "    .... s... .... s..."],
      [KICK, "     A... A... A... A..."],
    ],
  },
  // Durchlaufende Bassdrum ohne Snare, tiefes Grollen dazwischen, Randschläge gegen den Takt
  techno: {
    style: "Techno", bpm: 132, num: 4, den: 4,
    rows: [
      [HAT, "     g.X. g.X. g.X. g.X. | g.X. g.X. g.X. g.Xs"],
      [RIM, "     ...x ..x. .... .x.. | ...x ..x. .... .x.s", { 31: { p: 0.5 } }],
      [LOW_TOM, " ..gs ..gs ..gs ..gs | ..gs ..gs ..gs ..gs"],
      [KICK, "    A... A... A... A... | A... A... A... A..."],
    ],
  },
  // Schleppende Sechzehntel, die Snare kommt eine Spur zu spät
  boom_bap: {
    style: "Hip-Hop (Boom Bap)", bpm: 90, num: 4, den: 4, swing: 0.35,
    rows: [
      [HAT, "      X.x. X.x. X.x. X.xg | X.x. X.x. X.x. X..."],
      [OPEN_HAT, " .... .... .... .... | .... .... .... ..s."],
      [SNARE, "    .... A... .... A... | .... A..g .... A...", { 4: { s: 10 }, 12: { s: 10 }, 20: { s: 10 }, 28: { s: 10 } }],
      [KICK, "     X... ...x ..X. .... | X..x .... ..X. ...x"],
    ],
  },
  // Halbes Tempo: ein einziger Snare-Schlag je Takt auf der 3, dazu Wirbel in der Hi-Hat
  trap: {
    style: "Trap", bpm: 140, num: 4, den: 4,
    rows: [
      [HAT, "      x.x. x.x. x.xx x.x. | x.x. xxx. x.x. xx..", { 11: { r: 2 }, 20: { r: 3 }, 21: { r: 3 }, 28: { r: 2 }, 29: { r: 4 } }],
      [OPEN_HAT, " .... .... .... .... | .... .... .... ..x."],
      [SNARE, "    .... .... A... .... | .... .... A... ...."],
      [CLAP, "     .... .... x... .... | .... .... x... ...."],
      [KICK, "     X... ..x. .... ..x. | X..x .... ..x. ...."],
    ],
  },
  // Schwere Eins, durchlaufende Sechzehntel, viele Geisternoten auf der Snare
  funk: {
    style: "Funk", bpm: 100, num: 4, den: 4, swing: 0.12,
    rows: [
      [HAT, "      Xsxs Xsxs Xsxs Xsxs | Xsxs Xsxs Xsxs Xs.s"],
      [OPEN_HAT, " .... .... .... .... | .... .... .... ..x."],
      [SNARE, "    .... A..g .g.. A..g | ..g. A..g .g.. A.g."],
      [KICK, "     A..x .... ..x. ...x | A... ..x. .x.. ...."],
    ],
  },
  // One Drop: Die Eins bleibt leer, Bassdrum und Randschlag fallen gemeinsam auf die 3. Achtel-Raster.
  reggae: {
    style: "Reggae (One Drop)", bpm: 144, num: 4, den: 4, swing: 0.4,
    rows: [
      [HAT, "      xs Xs xs Xs | xs Xs xs X."],
      [OPEN_HAT, " .. .. .. .. | .. .. .. .s"],
      [RIM, "      .. .. A. .. | .. .s A. .."],
      [KICK, "     .. .. X. .. | .. .. X. .."],
    ],
  },
  // Randschlag in der Bossa-Clave über zwei Takte, Bassdrum im Herzschlag darunter. Achtel-Raster.
  bossa: {
    style: "Bossa Nova", bpm: 132, num: 4, den: 4,
    rows: [
      [HAT, "       xs xs xs xs | xs xs xs xs"],
      [PEDAL_HAT, " .. s. .. s. | .. s. .. s."],
      [RIM, "       X. .X .. X. | .. X. .X .."],
      [KICK, "      x. .s x. .s | x. .s x. .s"],
    ],
  },
  // Das Becken trägt den Beat, getretene Hi-Hat auf 2 und 4, Bassdrum nur angedeutet. Triolen-Raster.
  swing: {
    style: "Swing/Jazz", bpm: 144, num: 4, den: 4,
    rows: [
      [RIDE, "      x.. X.s x.. X.s | x.. X.s x.. X.s"],
      [PEDAL_HAT, " ... x.. ... x.. | ... x.. ... x.."],
      [SNARE, "     ... ..g ... ... | ..s ... ..g ...", { 5: { p: 0.6 }, 14: { p: 0.7 }, 20: { p: 0.6 } }],
      [KICK, "      s.. g.. g.. g.. | s.. g.. g.. g.s", { 23: { p: 0.5 } }],
    ],
  },
  // Schaukelnde Achtel mit kräftiger Snare auf 2 und 4
  shuffle: {
    style: "Shuffle-Blues", bpm: 112, num: 4, den: 4, swing: TRIPLET,
    rows: [
      [HAT, "      Xs Xs Xs Xs | Xs Xs Xs X."],
      [OPEN_HAT, " .. .. .. .. | .. .. .. .x"],
      [SNARE, "    .g Ag .g Ag | .g Ag .g A."],
      [KICK, "     X. .. Xx .. | X. .x X. .x"],
    ],
  },
  // Sehr schnell: zweite Bassdrum erst nach der 3, Snare fest auf 2 und 4
  drum_and_bass: {
    style: "Drum and Bass", bpm: 174, num: 4, den: 4,
    rows: [
      [HAT, "      X.x. X.x. X.x. X.xs | X.x. X.x. X.x. X..."],
      [OPEN_HAT, " .... .... .... .... | .... .... .... ..x."],
      [SNARE, "    .... A..g .... A... | .... A... .g.. A.g."],
      [KICK, "     A... .... ..X. .... | A... ..x. ..X. ...."],
    ],
  },
  // Große Trommel auf jedem Schritt, kleine Trommel dagegen, am Ende ein Wirbel in den Schlussschlag
  march: {
    style: "Marsch", bpm: 116, num: 2, den: 4,
    rows: [
      [CRASH, " s... .... | .... .... | s... .... | .... ...."],
      [SNARE, " ..X. ..X. | ..Xs X.X. | ..X. ..Xs | xsss A...", { 25: { r: 2 }, 26: { r: 4 }, 27: { r: 4 } }],
      [KICK, "  X... x... | X... x... | X... x... | X... X..."],
    ],
  },
  // Hum-ta-ta: tief auf der Eins, leicht auf 2 und 3. Achtel-Raster.
  waltz: {
    style: "Walzer", bpm: 168, num: 3, den: 4,
    rows: [
      [PEDAL_HAT, " .. x. x. | .. x. x."],
      [SNARE, "     .. x. s. | .. x. sg"],
      [KICK, "      A. .. .. | X. .. .."],
    ],
  },
  // Wie ein Rockbeat, dem das letzte Achtel fehlt. Die Achtel stehen einzeln, gezählt wird 2 + 2 + 3.
  seven_eight: {
    style: "Progressive (7/8)", bpm: 126, num: 7, den: 8,
    rows: [
      [HAT, "      X. x. X. x. X. x. x. | X. x. X. x. X. x. .."],
      [OPEN_HAT, " .. .. .. .. .. .. .. | .. .. .. .. .. .. x."],
      [SNARE, "    .. .. A. .. .. .. A. | .. .. A. .g .. .. A."],
      [KICK, "     A. .. .. .. X. x. .. | A. .x .. .. X. .. .."],
    ],
  },
} satisfies Record<string, BeatData>

export type BeatId = keyof typeof BEATS

export interface StartBeat {
  /** Name in der Oberfläche: `startbeat_${id}` in texts.ts */
  id: BeatId
  style: string
  /** Vorschlag in Vierteln je Minute, auch bei Achtel-Takten. Das Pattern selbst kennt kein Tempo. */
  bpm: number
  num: number
  den: number
  bars: number
}

const data = (id: BeatId): BeatData => BEATS[id]
const barsOf = ({ rows }: BeatData) => rows[0][1].split("|").length
const cells = (hits: string) => [...hits.replace(/[\s|]/g, "")]

/** Alle Start-Beats in der Reihenfolge, in der sie angeboten werden */
export const startBeats: readonly StartBeat[] = (Object.keys(BEATS) as BeatId[]).map((id) => {
  const { style, bpm, num, den } = data(id)
  return { id, style, bpm, num, den, bars: barsOf(data(id)) }
})

/**
 * Baut den Beat als neues Pattern. Jeder Aufruf liefert eigene Objekte, zwei Blöcke teilen sich also nie eine Note. Den
 * Namen gibt der Aufrufer mit, er hängt an der Sprache. Eine Note dauert einen Schritt, wie bei `setStep`.
 */
export function beatPattern(id: BeatId, name = ""): Pattern {
  const beat = data(id)
  const steps = cells(beat.rows[0][1]).length
  const length = (barsOf(beat) * beat.num * PPQ * 4) / beat.den
  const at = (step: number) => Math.round((step * length) / steps)
  const notes = beat.rows.flatMap(([pitch, hits, extras]) => cells(hits).flatMap((cell, step): Note[] => {
    if (cell === ".") return []
    const extra = extras?.[step]
    const [tick, velocity] = [at(step), LEVELS[cell]]
    return [extra ? [tick, at(step + 1) - tick, pitch, velocity, { ...extra }] : [tick, at(step + 1) - tick, pitch, velocity]]
  }))
  notes.sort((a, b) => a[0] - b[0] || a[2] - b[2])
  return { name, kind: "drums", length, grid: { steps, swing: beat.swing ?? 0 }, notes, events: [] }
}
