// Spurnamen der Vorlagen → Schlüssel für einen Namen, den man ohne Vorkenntnisse versteht (`easy_track_…`)
const KEYS = {
  Drums: "drums", Percussion: "percussion", Bass: "bass", "Synth Bass": "bass", "Upright Bass": "bass", Piano: "piano", "E-Piano": "epiano", Guitar: "guitar", Strings: "strings", Pad: "pad",
  Arpeggio: "arpeggio", Accordion: "accordion", Flute: "flute", Bells: "bells", Vibraphone: "vibraphone", Lead: "lead", Hook: "lead", Melody: "lead",
} as const
export type TrackKey = (typeof KEYS)[keyof typeof KEYS]
export const TRACK_KEYS = [...new Set(Object.values(KEYS))]
export const trackKey = (name: string): TrackKey | undefined => (KEYS as Record<string, TrackKey>)[name]
