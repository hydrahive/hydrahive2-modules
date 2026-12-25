// Was beim MusicXML-Import übernommen, geändert und weggelassen wurde. Der Urheberhinweis ist Fremdtext: nur als Text anzeigen.
export type Omitted = "grace" | "jumps" | "lyrics" | "microtones" | "key_changes" | "ornaments" | "slides" | "chord_names" | "sections" | "metronome" | "cue" | "repeats" | "unpitched" | "extra_programs" | "marks"
export type Changed = "rounded" | "shortened" | "tempo_limited" | "out_of_range" | "open_ties" | "uneven_bars" | "no_divisions" | "times" | "unisons"

export interface MusicXmlReport {
  tracks: number
  notes: number
  /** Takte, mit ausgespielten Wiederholungen */
  bars: number
  omitted: Partial<Record<Omitted, number>>
  changed: Partial<Record<Changed, number>>
  copyright: string
}
export const newReport = (): MusicXmlReport => ({ tracks: 0, notes: 0, bars: 0, omitted: {}, changed: {}, copyright: "" })
export function omit(r: MusicXmlReport, kind: Omitted, count = 1): void {
  if (count > 0) r.omitted[kind] = (r.omitted[kind] ?? 0) + count
}
export function change(r: MusicXmlReport, kind: Changed): void {
  r.changed[kind] = (r.changed[kind] ?? 0) + 1
}

const de = {
  found: (tracks: string, notes: string, bars: string) => `Übernommen: ${tracks} ${tracks === "1" ? "Spur" : "Spuren"}, ${notes} ${notes === "1" ? "Note" : "Noten"}, ${bars} ${bars === "1" ? "Takt" : "Takte"}`,
  copyright: "Urheberhinweis", omitted: "Nicht übernommen", changed: "Angepasst",
  grace: "Vorschlagsnoten", jumps: "Sprünge wie Dal Segno, Da Capo und Coda", lyrics: "Silben des Liedtexts", microtones: "Vierteltöne (auf den nächsten Halbton gerückt)", key_changes: "Tonart-Wechsel im Stück (die erste Tonart gilt)",
  ornaments: "Verzierungen wie Triller, Tremolo und Arpeggio (die Note selbst ist da)", slides: "Bindungen und Glissandi zwischen verschiedenen Tönen", chord_names: "Akkordsymbole, die wir nicht kennen", sections: "Abschnitte über der Grenze von 200",
  metronome: "Tempo-Angaben ohne lesbare Zahl", cue: "Stichnoten", repeats: "Wiederholungen mit unklarem Aufbau", unpitched: "Schläge ohne bekannten Klang", extra_programs: "weitere Instrumente in derselben Stimme (das erste gilt)", marks: "sonstige Vortragszeichen und Anweisungen",
  rounded: "Noten auf 480 Ticks je Viertel gerundet", shortened: "zu lange Texte gekürzt", tempo_limited: "Tempo-Angaben auf 400 BPM begrenzt", out_of_range: "Töne außerhalb des MIDI-Bereichs um Oktaven verschoben",
  open_ties: "Haltebögen ohne Fortsetzung", uneven_bars: "Takte, die nicht so lang sind, wie die Taktart sagt", no_divisions: "Stimmen ohne Angabe der Notenwerte", times: "Taktarten, die wir nicht genau so kennen", unisons: "gleiche Töne zur selben Zeit zu einem zusammengefasst",
}
const en: typeof de = {
  found: (tracks, notes, bars) => `Imported: ${tracks} ${tracks === "1" ? "track" : "tracks"}, ${notes} ${notes === "1" ? "note" : "notes"}, ${bars} ${bars === "1" ? "bar" : "bars"}`,
  copyright: "Copyright notice", omitted: "Not imported", changed: "Adjusted",
  grace: "grace notes", jumps: "jumps such as dal segno, da capo and coda", lyrics: "lyric syllables", microtones: "quarter tones (moved to the nearest semitone)", key_changes: "key changes within the piece (the first key applies)",
  ornaments: "ornaments such as trills, tremolo and arpeggio (the note itself is there)", slides: "slurs and glissandi between different notes", chord_names: "chord symbols we do not know", sections: "sections beyond the limit of 200",
  metronome: "tempo marks without a readable number", cue: "cue notes", repeats: "repeats with an unclear structure", unpitched: "hits without a known sound", extra_programs: "further instruments in the same part (the first applies)", marks: "other performance marks and directions",
  rounded: "notes rounded to 480 ticks per quarter", shortened: "overlong texts shortened", tempo_limited: "tempo values limited to 400 BPM", out_of_range: "notes outside the MIDI range moved by octaves",
  open_ties: "ties without a continuation", uneven_bars: "bars whose length does not match the time signature", no_divisions: "parts without a definition of note values", times: "time signatures we cannot represent exactly", unisons: "equal notes at the same time merged into one",
}

/** Der Bericht als fertige Zeilen für die Oberfläche. */
export function reportLines(r: MusicXmlReport, language: string): string[] {
  const german = language.startsWith("de"), t = german ? de : en, n = (v: number) => v.toLocaleString(german ? "de" : "en")
  return [
    t.found(n(r.tracks), n(r.notes), n(r.bars)), ...(r.copyright ? [`${t.copyright}: ${r.copyright}`] : []),
    ...Object.entries(r.omitted).map(([k, v]) => `${t.omitted}: ${n(v)} × ${t[k as Omitted]}`), ...Object.entries(r.changed).map(([k, v]) => `${t.changed}: ${n(v)} × ${t[k as Changed]}`),
  ]
}
