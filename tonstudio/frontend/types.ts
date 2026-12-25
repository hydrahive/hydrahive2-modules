// Typen passend zu backend/song_model.py und song_model_midi.py (Format hydrahive.song v2) und backend/providers/_base.py.
import type { AutomationCurve } from "./edit/automationModel"
import type { Limiter, Sidechain } from "./edit/dynamicsModel"
import type { Effects, Returns } from "./edit/effectModel"
import type { Mix } from "./edit/mixModel"

export interface SongSummary {
  id: string
  title: string
  version: number
  bpm: number | null
  key: string | null
  tracks: number
  updated_at: string
  created_at: string
}

export interface Clip {
  id: string
  source_rel: string
  t_start: number
  src_start: number
  src_end: number
  gain_db: number
  fade_in: number
  fade_out: number
  /** Tempo ohne Änderung der Tonhöhe, 0,5 bis 2: Auf der Zeitachse dauert der Clip (src_end - src_start) / tempo. Fehlt bei 1 */
  tempo?: number
}

/** Zusatz einer Note: Wahrscheinlichkeit 0..1, Wirbel 1..8, Verschiebung in Ticks */
export interface NoteExtra {
  p?: number
  r?: number
  s?: number
}

/** [Tick, Dauer, Tonhöhe 0–127, Anschlag 1–127], Ticks bezogen auf den Pattern-Anfang */
export type Note =
  | [tick: number, duration: number, pitch: number, velocity: number]
  | [tick: number, duration: number, pitch: number, velocity: number, extra: NoteExtra]

export type MidiEvent =
  | [tick: number, type: "cc", controller: number, value: number]
  | [tick: number, type: "bend", value: number]
  | [tick: number, type: "program" | "pressure", value: number]

/** Zeile des Beatcomputers. `swing` ersetzt den des Rasters, auch mit 0. */
export interface GridRow {
  mute?: boolean
  solo?: boolean
  swing?: number
}

export interface Pattern {
  name: string
  kind: "notes" | "drums"
  length: number
  /** `steps` Schritte im ganzen Pattern. `rows` je Tonhöhe („36“), fehlt es, gilt für keine etwas Eigenes. */
  grid: { steps: number; swing: number; rows?: Record<string, GridRow> }
  notes: Note[]
  events: MidiEvent[]
}

/** Block auf der Zeitachse. Ist er länger als sein Pattern, wiederholt es sich. */
export interface Part {
  id: string
  pattern_id: string
  tick_start: number
  length: number
  offset: number
  mute: boolean
}

export interface Instrument {
  /** "builtin" oder die ID einer eigenen Klangbank */
  soundfont: string
  bank: number
  program: number
  drums: boolean
  drum_map: string
}

interface TrackBase {
  id: string
  name: string
  role: "full" | "vocals" | "drums" | "bass" | "other" | "fx" | "guide"
  color: string | null
  gain_db: number
  pan: number
  mute: boolean
  solo: boolean
  inserts: Record<string, unknown>[]
  /** Anteile für Hall und Echo, 0 bis 1. Was fehlt, steht auf 0. */
  sends: Record<string, number>
  /** Kette vor dem Fader. Was in Grundstellung steht, fehlt. */
  effects?: Effects
  /** Weicht einer anderen Spur aus. Fehlt in Grundstellung. */
  sidechain?: Sidechain
  /** Kurven, die Regler dieser Spur bewegen, je Regler höchstens eine */
  automation: AutomationCurve[]
  /** ID aus `Song.groups`. Ohne Gruppe fehlt das Feld. */
  group?: string
}

/** Spuren unter einer gemeinsamen Kopfzeile. In `Song.tracks` stehen sie direkt hintereinander. */
export interface TrackGroup {
  id: string
  name: string
  /** `null`: die Farbe der ersten Spur */
  color: string | null
  /** Wirken zusätzlich zu den Schaltern der Spuren, siehe `audibleIds` */
  mute: boolean
  solo: boolean
  /** Lautstärke und Panorama der ganzen Gruppe, Grenzen wie bei einer Spur. In Grundstellung (0) fehlt das Feld. */
  gain_db?: number
  pan?: number
  /** Wie an der Spur, wirkt auf die ganze Gruppe. Fehlt in Grundstellung. */
  effects?: Effects
  sends?: Record<string, number>
  sidechain?: Sidechain
  /** Wie an der Spur. Ohne Kurven fehlt das Feld. */
  automation?: AutomationCurve[]
}

/** An der Summe bewegt sich nur die Lautstärke. */
export type MasterCurve = AutomationCurve & { param: "gain_db" }

export interface AudioTrack extends TrackBase {
  kind: "audio"
  clips: Clip[]
  /** Platz → Loop. Ohne Plätze fehlt das Feld. */
  slots?: Partial<Record<SlotName, AudioLoop>>
}

/** Audio-Loop aus der Bibliothek auf einem Platz einer Audiospur */
export interface AudioLoop {
  source_rel: string
  /** Ausschnitt der Datei in Sekunden, `null`: bis zum Schluss */
  start_s: number
  end_s: number | null
  /** Ganze Takte, die ein Durchlauf füllt, 1 bis 256 */
  bars: number
  gain_db: number
}

/** Platz einer Spur: ein Pattern oder ein Audio-Loop, alle stehen in `SLOTS` (edit/limits.ts). */
export type SlotName = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H"

/** Eigenes Sample aus der Bibliothek statt des Klangs einer Tonhöhe */
export interface Pad {
  source_rel: string
  /** Ausschnitt der Datei in Sekunden, `null`: bis zum Schluss */
  start_s: number
  end_s: number | null
  /** Halbtöne, auch Bruchteile */
  tune: number
  gain_db: number
  pan: number
  /** 0: keine, sonst Gruppe 1 bis 8, deren Pads sich gegenseitig abschneiden */
  choke: number
}

export interface MidiTrack extends TrackBase {
  kind: "midi"
  instrument: Instrument
  transpose: number
  velocity_offset: number
  delay_ms: number
  parts: Part[]
  /** Eingefroren: spielt fertig gerechneten Klang, den der Browser selbst rechnet. Sonst fehlt das Feld. */
  frozen?: true
  /** Platz → Pattern-ID. Ein Platz hält sein Pattern im Song, auch ohne Block. Ohne Plätze fehlt das Feld. */
  slots?: Partial<Record<SlotName, string>>
  /** Tonhöhe im Pattern als Text („36“, ohne `transpose`) → Sample. Ohne Pads fehlt das Feld. */
  pads?: Partial<Record<string, Pad>>
}

export type Track = AudioTrack | MidiTrack

export interface Section {
  id: string
  name: string
  kind: "intro" | "verse" | "prechorus" | "chorus" | "bridge" | "solo" | "outro" | "other"
  tick_start: number
  tick_end: number
  lyrics_section: string | null
}

export interface TempoPoint {
  tick: number
  bpm: number
  /** Das Tempo läuft gleichmäßig über die Ticks bis zum nächsten Punkt. Sonst fehlt das Feld, und es springt dort. */
  ramp?: true
}

export interface SignaturePoint {
  tick: number
  num: number
  den: number
}

/** Alte v1-Songs hebt der Server beim Lesen an, hier kommt immer v2 an. */
export interface Song {
  format: "hydrahive.song"
  format_version: 2
  id: string
  version: number
  title: string
  ppq: 480
  /** bpm und time_signature sind Anzeige-Werte und folgen dem ersten Eintrag der Karten */
  bpm: number
  time_signature: string
  tempo_map: TempoPoint[]
  signature_map: SignaturePoint[]
  key: string | null
  chords: { tick: number; name: string }[]
  sections: Section[]
  patterns: Record<string, Pattern>
  tracks: Track[]
  /** Ohne Gruppen fehlt das Feld. Gruppen ohne Spur gibt es nicht. */
  groups?: TrackGroup[]
  /** `loudness_lufs` ist ein Zielwert und ändert nichts am Klang. Ohne eingestellten Limiter und ohne Kurven fehlen die Felder. */
  master: { gain_db: number; loudness_lufs: number; limiter?: Limiter; automation?: MasterCurve[] }
  /** Einstellungen von Hall und Echo. Was in Grundstellung steht, fehlt. */
  returns?: Returns
  /** Mix-Stände. Ohne Stände fehlt das Feld. */
  mixes?: Mix[]
  lyrics: { ref: unknown }
  score: Score
  created_at: string
  updated_at: string
}

/** Text aus einer MIDI-Datei. Fremdtext: nur als Text anzeigen. */
export type ScoreText = [tick: number, kind: "text" | "name" | "instrument" | "lyric" | "cue" | "program" | "device", text: string]

/** Herkunft der Noten. `ref` ist der Pfad des Originals im Projekt. */
export interface Score {
  ref: unknown
  format?: "midi" | "musicxml"
  file_name?: string
  copyright?: string
  texts?: ScoreText[]
}

/** Neuer Song, wie ihn der Browser anlegt. Den Rest setzt der Server. */
export type SongDraft = Omit<Song, "format" | "format_version" | "id" | "version" | "created_at" | "updated_at">

export interface SongVersion {
  version: number
  current: boolean
  label: string
  format_version: number
  updated_at: string
}

/** Hochgeladene Datei mit Begleitdaten (backend/file_store.py) */
interface StoredFile {
  id: string
  /** Dateiname beim Hochladen, nur zur Anzeige */
  name: string
  size_bytes: number
  sha256: string
  created_at: string
  created_by: string
}

/** Eigene Klangbank eines Projekts */
export type Soundfont = StoredFile

/** Klang einer Klangbank. Der Name ist bei eigenen Klangbänken Fremdtext. */
export interface SoundPreset {
  name: string
  bank: number
  program: number
  drums: boolean
}

/** Original einer importierten MIDI-Datei, `source_rel` kommt in `Score.ref` */
export interface ScoreFile extends StoredFile {
  source_rel: string
}

export interface LibraryItem {
  source_rel: string
  /** `recording`: vom Mikrofon, siehe core/recording.ts */
  origin: "generated" | "upload" | "project" | "template" | "recording"
  /** Herkunft für die Gliederung: eigene Tonstudio-Clips, Atelier, Agenten (generated/), Musicplayer-Upload */
  group: "tonstudio" | "atelier" | "generated" | "media"
  name: string
  /** false = nur der (nichtssagende) Dateiname bekannt */
  named?: boolean
  /** weitere Fundorte mit identischem Inhalt */
  copies?: string[]
  duration: number | null
  model: string | null
  backend: string | null
  prompt: string | null
  created_at: string | null
  size_bytes?: number
}

export interface MusicModel {
  id: string
  name: string
  backend: string
  lyrics: boolean
  image_ref: boolean
  audio_ref: boolean
  instrumental_switch: boolean
  max_seconds: number | null
  local: boolean
  price_note: string
  /** Je Anfrage, `null`: unbekannt */
  price_usd: number | null
  license_note: string
  notes: string[]
}

/** Bestellung einer Aufnahme (backend/produce.py) */
export interface ProduceOrder {
  job_id: string
  model: string
  prompt: string
  template_rel: string
  song_id: string
  name: string
  /** Songstelle in Sekunden, an der die Vorlage beginnt */
  from_s: number
  /** So viel lauter als die Skizze im Song ist die hochgeladene Vorlage, in dB. Fehlt bei älteren Aufträgen. */
  template_gain_db?: number | null
  /** Welche Version des Liedtexts gesungen wird. Sie steht danach auch in der Begleitdatei des Clips. */
  lyrics_version?: number | null
  /** Singt jemand? `null` oder fehlend: nicht bekannt, dann lässt sich die Fassung nicht nachbearbeiten. */
  vocals?: boolean | null
  /** Nachbearbeiten: Statt der Vorlage geht diese Fassung hinaus. `source_name` ergänzt der Server. */
  edit?: { source_rel: string; kind: EditKind; source_name?: string } | null
}

export type EditKind = "remove" | "add" | "swap" | "isolate" | "section" | "extend"

export interface ProduceJob extends ProduceOrder {
  state: "running" | "done" | "error"
  /** recitation, prohibited, credit, timeout, no_key, empty oder failed */
  code: string | null
  message: string
  result: { source_rel: string; duration: number } | null
  created_at: string
}

/** Liedtext eines Songs. Ohne gespeicherten Text ist `version` 0. */
export interface SongLyrics {
  version: number
  text: string
}

export interface LyricsVersion {
  version: number
  current: boolean
  updated_at: string
}

export interface MusicRequest {
  style: string
  description: string
  bpm: number | null
  key: string | null
  duration_s: number | null
  instrumental: boolean
  lyrics: string
}

export interface GenerateResult extends LibraryItem {
  returned_text: string
  price_note: string
}

export type ExportFormat = "wav" | "flac" | "mp3"

/** Bestellung eines Mixdowns. `bits` zählt bei WAV und FLAC, `bitrate` in kbit/s bei MP3. */
export interface ExportOrder {
  song_id: string
  name: string
  format: ExportFormat
  bits: 16 | 24
  bitrate: 192 | 256 | 320
  sample_rate: 44100 | 48000
  /** Werte je Kanal */
  frames: number
}

/** Datei eines Export-Pakets, der Mix genau einmal */
export interface PackageFile {
  kind: "mix" | "track" | "group"
  name: string
  track_ids: string[]
}

/** Export-Paket: Mix und Einzelspuren, alle gleich lang */
export interface PackageOrder extends Omit<ExportOrder, "format" | "bitrate"> {
  audio: "wav" | "flac"
  song_version: number
  bpm: number
  key: string | null
  /** Gemessene Lautheit des Mix in LUFS */
  loudness: number | null
  /** Sekunden ab Anfang der Dateien */
  sections: { name: string; kind: Section["kind"]; t_start: number; t_end: number }[]
  lyrics: string | null
  /** Version des Liedtexts, `null`: Er stammt aus der MIDI-Datei, oder es gibt keinen. */
  lyrics_version: number | null
  files: PackageFile[]
}

/** Aufnahme vom Mikrofon, immer 24 Bit */
export interface RecordingOrder {
  name: string
  channels: 1 | 2
  /** Echte Rate des Geräts, 8000 bis 96000 */
  sample_rate: number
  /** Werte je Kanal */
  frames: number
}

/** Fertige Datei auf dem Server */
export interface ExportFile extends Omit<ExportOrder, "frames" | "format"> {
  format: ExportFormat | "zip"
  export_id: string
  duration: number
  bytes: number
  created_at: string
  created_by: string
}
