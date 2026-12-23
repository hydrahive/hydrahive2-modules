import type { TrackEvents } from "../core/flatten"
import type { MidiEvent } from "../types"

export interface EngineTrack {
  id: string
  /** "builtin" oder die ID einer eigenen Klangbank */
  soundfont: string
  program: number
  bank: number
  drums: boolean
  /** Lautstärke in dB, ab -60 stumm */
  gainDb: number
  /** -1 links … 1 rechts */
  pan: number
  mute: boolean
  solo: boolean
}

/** Zeiten sind Sekunden auf der Uhr des AudioContext, ohne Angabe sofort. Unbekannte Spuren werden übergangen. */
export interface StudioEngine {
  /** Summe aller Spuren. Hängt bereits am Ausgang des Kontexts. */
  readonly output: AudioNode
  /**
   * Lautstärke, Panorama, Stumm und Solo wirken sofort, auch wenn noch eine Klangbank lädt. Bei mehreren Aufrufen
   * hintereinander gilt der letzte, überholte werden übersprungen. Fehlt eine Klangbank, werden trotzdem alle Spuren
   * gesetzt (mit Ersatzklang) und danach der Fehler gemeldet.
   * Mit `events` sind danach auch alle Klänge entpackt, die diese Noten brauchen. Ohne gelten die zuletzt genannten.
   * `true`: Klänge wurden neu gesetzt. Wer gerade spielt, muss den Reglerstand der Spuren neu senden.
   */
  setTracks(tracks: EngineTrack[], events?: readonly TrackEvents[]): Promise<boolean>
  /** Eingang des Kanalzugs, für fertigen Klang statt Noten. `null`, solange der Motor die Spur nicht kennt. */
  input(trackId: string): AudioNode | null
  noteOn(trackId: string, pitch: number, velocity: number, time?: number): void
  noteOff(trackId: string, pitch: number, time?: number): void
  /** Der Tick im Ereignis wird nicht beachtet, es zählt `time`. */
  event(trackId: string, ev: MidiEvent, time?: number): void
  /** Regler, Tonhöhenrad und Instrument der Spur auf Grundstellung, wie vor dem ersten Ereignis eines Songs. */
  resetTrack(trackId: string, time?: number): void
  /** Spitzenpegel 0..1 am Ende des Kanalzugs (nach Lautstärke, Stumm und Solo), rund die letzten 45 ms. */
  level(trackId: string): number
  /**
   * Sofort still, auch bereits vorausgeplante Noten. Regler und Tonhöhenrad gehen auf Grundstellung.
   * Die Bibliothek kann geplante Noten nicht zurücknehmen, sie werden zu ihrem Zeitpunkt abgeschnitten. Wer gleich
   * danach weiterspielt, setzt den neuen Anfang deshalb hinter die letzte vorher geplante Note.
   */
  panic(): void
  /** Gibt alles frei. Den AudioContext schließt, wer ihn angelegt hat. */
  dispose(): Promise<void>
}

/** Liefert die SF2/SF3-Datei zu einer Klangbank-ID. */
export type LoadBank = (id: string) => Promise<ArrayBuffer>
