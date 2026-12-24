// Voreinstellungen je Effekt und fertige Ketten. Was nicht genannt ist, steht auf dem Grundwert. Die Namen stehen in texts.ts:
// `fx_preset_<Effekt>_<ID>` und `fx_chain_<ID>`.
import type { AllReturns, EffectName, SendName } from "./effectModel"
import type { EffectPatch } from "./effects"

export const PRESETS = {
  filter: {
    warm: { type: "lowpass", freq: 3500 }, rumble: { type: "highpass", freq: 90 }, phone: { type: "bandpass", freq: 1400, q: 1.2 }, muffled: { type: "lowpass", freq: 600, q: 1.4 },
  },
  eq: {
    presence: { low: { gain_db: -2 }, low_mid: { freq: 350, gain_db: -3 }, high_mid: { freq: 3500, gain_db: 4 }, high: { freq: 10000, gain_db: 2 } },
    bass_boost: { low: { freq: 90, gain_db: 6 }, low_mid: { freq: 300, gain_db: -2 } },
    smile: { low: { gain_db: 4 }, low_mid: { freq: 500, gain_db: -3 }, high: { gain_db: 4 } },
    air: { high_mid: { freq: 5000, gain_db: 1.5 }, high: { freq: 12000, gain_db: 5 } },
  },
  compressor: {
    gentle: { threshold_db: -20, ratio: 2, attack_ms: 20, release_ms: 200, gain_db: 2 }, vocal: { threshold_db: -26, ratio: 4, attack_ms: 8, release_ms: 160, gain_db: 5 },
    punch: { threshold_db: -22, ratio: 5, attack_ms: 30, release_ms: 90, gain_db: 5 }, hard: { threshold_db: -32, ratio: 12, attack_ms: 2, release_ms: 120, gain_db: 9 },
  },
  distortion: {
    tape: { drive_db: 6, tone_hz: 12000, mix: 0.6 }, crunch: { drive_db: 18, tone_hz: 6000 }, lead: { drive_db: 30, tone_hz: 5000, gain_db: -2 }, fuzz: { drive_db: 40, tone_hz: 3500, gain_db: -4 },
  },
  chorus: {
    subtle: { rate_hz: 0.4, depth_ms: 1.5, mix: 0.3 }, wide: { rate_hz: 0.7, depth_ms: 4, mix: 0.6 }, shimmer: { rate_hz: 3, depth_ms: 1, mix: 0.5 },
  },
  reverb: {
    room: { length_s: 0.6, predelay_ms: 5, damping_hz: 7000 }, hall: { length_s: 2.4, predelay_ms: 25, damping_hz: 6000 }, cathedral: { length_s: 6, predelay_ms: 50, damping_hz: 4000 }, plate: { length_s: 1.6, predelay_ms: 0, damping_hz: 12000 },
  },
  echo: {
    slap: { note: "1/16", feedback: 0.1, damping_hz: 6000 }, dotted: { note: "1/8d", feedback: 0.4 }, ping_pong: { note: "1/8", feedback: 0.5, ping_pong: true }, dub: { note: "1/4d", feedback: 0.7, damping_hz: 2000 },
  },
} as const satisfies { [E in EffectName]: Record<string, EffectPatch<E>> } & { [S in SendName]: Record<string, Partial<AllReturns[S]>> }
export type PresetId<N extends keyof typeof PRESETS> = Extract<keyof (typeof PRESETS)[N], string>

/** Je Effekt eine Voreinstellung, dazu die Anteile für Hall und Echo */
export const CHAINS = {
  vocals: { effects: { filter: "rumble", eq: "presence", compressor: "vocal" }, sends: { reverb: 0.2, echo: 0.08 } },
  drums: { effects: { eq: "smile", compressor: "punch" }, sends: { reverb: 0.08 } },
  bass: { effects: { eq: "bass_boost", compressor: "hard", distortion: "tape" }, sends: {} },
  guitar: { effects: { filter: "rumble", eq: "presence", distortion: "crunch", chorus: "subtle" }, sends: { reverb: 0.15 } },
  synth: { effects: { eq: "air", chorus: "wide" }, sends: { reverb: 0.2, echo: 0.2 } },
} as const satisfies Record<string, { effects: { [E in EffectName]?: PresetId<E> }; sends: { [S in SendName]?: number } }>
export type ChainId = keyof typeof CHAINS
