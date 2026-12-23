// Gespieltes aus jeder Quelle: PC-Tastatur, Bildschirm-Klaviatur, Pads und MIDI-Geräte liefern dieselben Ereignisse.

/**
 * `time`: Uhr des AudioContext in Sekunden. `pitch` wie im Pattern, ohne `transpose` der Spur. `velocity` 1–127,
 * `value` wie im Song: Regler 0–127, Tonhöhenrad 0–16383 mit 8192 als Mitte.
 */
export type PlayEvent =
  | { type: "on"; pitch: number; velocity: number; time: number }
  | { type: "off"; pitch: number; time: number }
  | { type: "cc"; controller: number; value: number; time: number }
  | { type: "bend"; value: number; time: number }
