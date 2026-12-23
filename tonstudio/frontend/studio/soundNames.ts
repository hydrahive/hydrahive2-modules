// Anzeigenamen der mitgelieferten Klangbank, Deutsch und Englisch. Der Import benennt Spuren weiter mit GM_NAMES.
import { GM_NAMES } from "../midi/gm"
import type { Instrument, SoundPreset } from "../types"

/** Eine Zeile je GM-Familie: Name deutsch, Name englisch, dann die acht Klänge auf Deutsch */
const FAMILIES = `Klavier|Piano|Konzertflügel|Heller Flügel|E-Flügel|Honky-Tonk-Klavier|E-Piano 1|E-Piano 2|Cembalo|Clavinet
Glocken & Mallets|Chromatic percussion|Celesta|Glockenspiel|Spieluhr|Vibraphon|Marimba|Xylophon|Röhrenglocken|Hackbrett
Orgel|Organ|Zugriegel-Orgel|Perkussive Orgel|Rock-Orgel|Kirchenorgel|Harmonium|Akkordeon|Mundharmonika|Bandoneon
Gitarre|Guitar|Konzertgitarre (Nylon)|Westerngitarre (Stahl)|Jazzgitarre|E-Gitarre (clean)|E-Gitarre (gedämpft)|E-Gitarre (Overdrive)|E-Gitarre (Verzerrer)|Gitarren-Flageolett
Bass|Bass|Kontrabass (gezupft)|E-Bass (Finger)|E-Bass (Plektrum)|Bundloser Bass|Slap-Bass 1|Slap-Bass 2|Synth-Bass 1|Synth-Bass 2
Streicher & Harfe|Strings|Violine|Bratsche|Cello|Kontrabass (gestrichen)|Streicher-Tremolo|Streicher-Pizzicato|Harfe|Pauken
Ensemble & Chor|Ensemble|Streichorchester 1|Streichorchester 2|Synth-Streicher 1|Synth-Streicher 2|Chor „Aah“|Stimmen „Ooh“|Synth-Stimme|Orchester-Schlag
Blechbläser|Brass|Trompete|Posaune|Tuba|Trompete (gedämpft)|Waldhorn|Blechbläser-Satz|Synth-Bläser 1|Synth-Bläser 2
Rohrblatt|Reed|Sopransaxophon|Altsaxophon|Tenorsaxophon|Baritonsaxophon|Oboe|Englischhorn|Fagott|Klarinette
Flöten|Pipe|Piccoloflöte|Querflöte|Blockflöte|Panflöte|Flaschenton|Shakuhachi|Pfeifen|Okarina
Synth-Solo|Synth lead|Solo 1 (Rechteck)|Solo 2 (Sägezahn)|Solo 3 (Calliope)|Solo 4 (Chiff)|Solo 5 (Charang)|Solo 6 (Stimme)|Solo 7 (Quinten)|Solo 8 (Bass + Solo)
Synth-Flächen|Synth pad|Fläche 1 (New Age)|Fläche 2 (warm)|Fläche 3 (Polysynth)|Fläche 4 (Chor)|Fläche 5 (gestrichen)|Fläche 6 (metallisch)|Fläche 7 (Halo)|Fläche 8 (Sweep)
Synth-Effekte|Synth effects|Effekt 1 (Regen)|Effekt 2 (Filmmusik)|Effekt 3 (Kristall)|Effekt 4 (Atmosphäre)|Effekt 5 (Helligkeit)|Effekt 6 (Kobolde)|Effekt 7 (Echos)|Effekt 8 (Science-Fiction)
Weltinstrumente|Ethnic|Sitar|Banjo|Shamisen|Koto|Kalimba|Dudelsack|Fiedel|Shehnai
Perkussion|Percussive|Glöckchen|Agogo|Steeldrums|Holzblock|Taiko-Trommel|Melodisches Tom|Synth-Trommel|Becken rückwärts
Geräusche|Sound effects|Gitarren-Rutschen|Atemgeräusch|Meeresrauschen|Vogelzwitschern|Telefonklingeln|Hubschrauber|Applaus|Schuss`
  .split("\n").map((line) => line.split("|"))

/** Varianten und Schlagzeug-Kits: Name in der Klangbank → deutsch, englisch (leer: wie in der Datei). Ohne Nummer dahinter. */
const OTHERS = new Map(`Dry Strings|Streicher trocken|
Temple Blocks|Tempelblöcke|
Mellow Yamaha Grand|Weicher Flügel|Mellow Grand
Detuned EP|E-Piano verstimmt|Detuned Electric Piano
Coupled Harpsichord|Cembalo gekoppelt|
Church Bell|Kirchenglocke|
Detuned Organ|Orgel verstimmt|
Church Organ|Kirchenorgel|
Italian Accordion|Italienisches Akkordeon|
Ukulele|Ukulele|
12 String Guitar|Zwölfsaitige Gitarre|
Hawaiian Guitar|Hawaii-Gitarre|
Funk Guitar|Funk-Gitarre|
Feedback Guitar|Gitarre mit Rückkopplung|
Guitar Feedback|Gitarren-Rückkopplung|
Synth Bass|Synth-Bass|
Slow Violin|Langsame Violine|
Orchestral Pad|Orchester-Fläche|
Synth Strings|Synth-Streicher|
Brass|Blechbläser|
Synth Brass|Synth-Bläser|
Sine Wave|Sinuston|
Taisho Koto|Taisho-Koto|
Castanets|Kastagnetten|
Concert Bass Drum|Große Trommel|
Melo Tom|Melodisches Tom|Melodic Tom
808 Tom|808-Tom|
Mandolin|Mandoline|
Standard|Standard|
Room|Raum|
Power|Power|
Electronic|Elektronisch|
TR-808|TR-808|
Jazz|Jazz|
Brush|Besen|
Orchestra Kit|Orchester|Orchestra
MarchingSnare|Marsch: Kleine Trommel|Marching Snare
OldMarchingBass|Marsch: Große Trommel (alt)|Marching Bass (old)
Marching Cymbals|Marsch: Becken|
NewMarchingBass|Marsch: Große Trommel (neu)|Marching Bass (new)
OldMarchingTenor|Marsch: Tenortrommel (alt)|Marching Tenor (old)
MarchingTenor|Marsch: Tenortrommel|Marching Tenor`.split("\n").map((line) => {
  const [file, de, en] = line.split("|")
  return [file, { de, en: en || file }] as const
}))

type Sound = Pick<Instrument, "bank" | "program" | "drums">
const german = (language: string) => language.startsWith("de")

export const familyName = (index: number, language: string) => FAMILIES[index][german(language) ? 0 : 1]
export const familyOf = (program: number) => Math.floor(program / 8)

/** Name eines der 128 Grundklänge */
export const gmLabel = (program: number, language: string) =>
  (german(language) ? FAMILIES[familyOf(program)]?.[2 + (program % 8)] : GM_NAMES[program]) ?? ""

/** Name eines Klangs der mitgelieferten Klangbank */
export function builtinLabel({ bank, program, drums, name }: SoundPreset, language: string): string {
  if (!drums && bank === 0) return gmLabel(program, language)
  const [, stem, nr] = /^(.*?)( \d+)?$/.exec(name) ?? [, name, ""]
  const known = OTHERS.get(stem ?? "")
  return known ? (german(language) ? known.de : known.en) + (nr ?? "") : name
}

/** Der Klang einer Klangbank zu einem Instrument. Schlagzeug sucht der Klangmotor notfalls nur nach dem Programm. */
export function findSound(presets: readonly SoundPreset[] | undefined, sound: Sound): SoundPreset | undefined {
  const fits = (p: SoundPreset) => p.drums === sound.drums && p.program === sound.program
  return presets?.find((p) => fits(p) && p.bank === sound.bank) ?? (sound.drums ? presets?.find(fits) : undefined)
}

export interface SoundGroup {
  /** Nummer der GM-Familie, sonst Klänge oder Kits einer Klangbank */
  id: number | "sounds" | "kits"
  sounds: { preset: SoundPreset; label: string }[]
}

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

/** Klänge einer Klangbank in Gruppen, gefiltert nach allen Suchwörtern. Gesucht wird in beiden Sprachen. */
export function soundGroups(presets: readonly SoundPreset[], builtin: boolean, search: string, language: string): SoundGroup[] {
  const words = plain(search).split(/\s+/).filter(Boolean)
  const groups = new Map<SoundGroup["id"], SoundGroup["sounds"]>()
  for (const preset of [...presets].sort((a, b) => Number(a.drums) - Number(b.drums) || a.program - b.program || a.bank - b.bank)) {
    const family = familyOf(preset.program)
    const id = preset.drums ? "kits" : builtin ? family : "sounds"
    const label = builtin ? builtinLabel(preset, language) : preset.name || `${preset.program + 1}`
    const text = builtin
      ? ["de", "en"].flatMap((l) => [builtinLabel(preset, l), preset.drums ? "Schlagzeug Drums Kit" : familyName(family, l)]).join(" ")
      : `${label} ${preset.program + 1}`
    if (!words.every((w) => plain(text).includes(w))) continue
    const list = groups.get(id)
    if (list) list.push({ preset, label })
    else groups.set(id, [{ preset, label }])
  }
  return [...groups].map(([id, sounds]) => ({ id, sounds }))
}
