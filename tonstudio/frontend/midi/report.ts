// Was beim Import übernommen, geändert und weggelassen wurde. Der Urheberhinweis ist Fremdtext: nur als Text anzeigen.

export type Omitted =
  | "sysex" | "poly_pressure" | "release_velocity" | "silent_channel" | "key_changes" | "markers" | "texts" | "other"
export type Changed = "rounded" | "unfinished" | "shortened" | "tempo_limited"

export interface ImportReport {
  tracks: number
  notes: number
  omitted: Partial<Record<Omitted, number>>
  changed: Partial<Record<Changed, number>>
  copyright: string
}

export const newReport = (): ImportReport => ({ tracks: 0, notes: 0, omitted: {}, changed: {}, copyright: "" })
export function omit(r: ImportReport, kind: Omitted, count = 1): void {
  if (count > 0) r.omitted[kind] = (r.omitted[kind] ?? 0) + count
}
export function change(r: ImportReport, kind: Changed): void {
  r.changed[kind] = (r.changed[kind] ?? 0) + 1
}

const de = {
  found: (tracks: string, notes: string) =>
    `Übernommen: ${tracks} ${tracks === "1" ? "Spur" : "Spuren"}, ${notes} ${notes === "1" ? "Note" : "Noten"}`,
  copyright: "Urheberhinweis",
  omitted: "Nicht übernommen",
  changed: "Angepasst",
  sysex: "SysEx-Nachrichten (Geräte-Einstellungen)",
  poly_pressure: "Druck einzelner Tasten",
  release_velocity: "Loslass-Geschwindigkeit von Noten",
  silent_channel: "Einstellungen für Kanäle ohne Noten",
  key_changes: "Tonart-Wechsel im Stück (die erste Tonart gilt)",
  markers: "Marken über der Grenze von 200",
  texts: "Texte über der Grenze von 5.000",
  other: "sonstige Angaben",
  rounded: "Noten auf 480 Ticks je Viertel gerundet",
  unfinished: "Noten ohne Ende (reichen jetzt bis zum Ende ihrer Spur)",
  shortened: "zu lange Texte gekürzt",
  tempo_limited: "Tempo-Angaben auf 400 BPM begrenzt",
}
const en: typeof de = {
  found: (tracks, notes) =>
    `Imported: ${tracks} ${tracks === "1" ? "track" : "tracks"}, ${notes} ${notes === "1" ? "note" : "notes"}`,
  copyright: "Copyright notice",
  omitted: "Not imported",
  changed: "Adjusted",
  sysex: "SysEx messages (device settings)",
  poly_pressure: "pressure of single keys",
  release_velocity: "release velocity of notes",
  silent_channel: "settings for channels without notes",
  key_changes: "key changes within the piece (the first key applies)",
  markers: "markers beyond the limit of 200",
  texts: "texts beyond the limit of 5,000",
  other: "other data",
  rounded: "notes rounded to 480 ticks per quarter",
  unfinished: "notes without an end (now last until the end of their track)",
  shortened: "overlong texts shortened",
  tempo_limited: "tempo values limited to 400 BPM",
}

/** Der Bericht als fertige Zeilen für die Oberfläche. */
export function reportLines(r: ImportReport, language: string): string[] {
  const german = language.startsWith("de")
  const t = german ? de : en
  const n = (v: number) => v.toLocaleString(german ? "de" : "en")
  const lines = [t.found(n(r.tracks), n(r.notes))]
  if (r.copyright) lines.push(`${t.copyright}: ${r.copyright}`)
  for (const [k, v] of Object.entries(r.omitted)) lines.push(`${t.omitted}: ${n(v)} × ${t[k as Omitted]}`)
  for (const [k, v] of Object.entries(r.changed)) lines.push(`${t.changed}: ${n(v)} × ${t[k as Changed]}`)
  return lines
}
