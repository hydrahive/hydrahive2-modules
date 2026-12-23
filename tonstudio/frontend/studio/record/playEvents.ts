/**
 * Gespieltes von PC-Tastatur, Bildschirm-Klaviatur, Pads und MIDI-Geräten, überall in dieser Form. `time` ist die Uhr des
 * AudioContext in Sekunden, `pitch` die Tonhöhe wie im Pattern, ohne `transpose` der Spur.
 */
export type PlayEvent =
  | { type: "on"; pitch: number; velocity: number; time: number }
  | { type: "off"; pitch: number; time: number }
  | { type: "cc"; controller: number; value: number; time: number }
  | { type: "bend"; value: number; time: number }
