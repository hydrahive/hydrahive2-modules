// Auftrag an das Musikmodell in Worten. Englisch, weil die Vorgaben von Google und die Hörtests es sind.
import { tempoAt } from "../../core/time"
import type { Song } from "../../types"

export const STYLES = {
  rock: "a full modern cinematic rock production: live drums, electric bass, wide distorted guitars on the chords, piano, and a lead electric guitar",
  orchestra: "a real, large symphony orchestra in a concert hall: lush strings, bright brass, agile woodwinds, timpani and cymbals, cinematic recording quality",
  synthwave: "an 80s synthwave production: gated-reverb drums, pulsing analog bass, shimmering pads, neon lead synths, wide stereo",
  techno: "a driving melodic techno production: deep punchy kick, rolling bass, crisp hi-hats, evolving analog synths, club-ready mix",
  hiphop: "a modern hip-hop production: hard-hitting drums, deep 808 bass, dusty samples, warm keys, spacious mix",
  pop: "a polished modern pop production: punchy drums, warm bass, bright synths, layered guitars, radio-ready mix",
  jazz: "an intimate jazz club recording: brushed drums, upright bass, grand piano, warm tenor saxophone, natural room sound",
  metal: "a massive modern metal production: tight double-kick drums, down-tuned rhythm guitars, growling bass, soaring lead guitar",
  folk: "a warm acoustic folk production: fingerpicked guitars, upright bass, fiddle, hand percussion, close and natural",
} as const
export type StyleId = keyof typeof STYLES
export const STYLE_IDS = Object.keys(STYLES) as StyleId[]

export interface Wish {
  style: StyleId | null
  /** Eigene Worte, zusätzlich oder statt eines Stils */
  extra: string
  /** `close`: eng an der Vorlage, `free`: nur als Anregung */
  faith: "close" | "free"
  /** Leer: instrumental */
  lyrics: string
  vocals: boolean
  voice: "female" | "male" | "choir"
}
export const VOICES = ["female", "male", "choir"] as const

const VOICE: Record<Wish["voice"], string> = { female: "female vocals", male: "male vocals", choir: "a mixed choir" }

/** Länge des Auftrags in Zeichen, wie `OrderIn.prompt` in routes_produce.py */
export const MAX_PROMPT = 12_000
export const NO_VOCALS = "Instrumental only, no vocals."
const SUNG = "Add expressive"

const VOICES_NAMED = "vocals?|voices?|sing(?:s|ing|ers?)?|sung|choirs?|lyrics|rap(?:s|ping|per)?|humming|gesang|gesungen|singen|singt|sänger(?:in)?|chor|chöre|stimmen?|a ?cappella"
/** Singt in dieser Aufnahme jemand? `null`: Der Auftrag ist von Hand geändert oder widerspricht sich, dann weiß es niemand sicher. */
export function vocalsIn(prompt: string): boolean | null {
  if (!prompt.includes(NO_VOCALS)) return prompt.includes(SUNG) ? true : null
  const rest = prompt.replace(new RegExp(`\\b(?:no|without|ohne|keine?n?)\\s+(?:${VOICES_NAMED})\\b`, "gi"), "")
  return new RegExp(`\\b(?:${VOICES_NAMED})\\b`, "i").test(rest) ? null : false
}

export function buildPrompt(song: Song, from: number, { style, extra, faith, lyrics, vocals, voice }: Wish): string {
  const steady = song.tempo_map.length < 2
  const facts = [steady && `${Math.round(tempoAt(song.tempo_map, from) * 100) / 100} BPM`, song.key].filter(Boolean).join(", ")
  const tempo = `exact timeline and tempo${facts && ` (${facts})`}`
  const sound = [style && STYLES[style], extra.trim()].filter(Boolean).join(". ") || "a full, professionally produced arrangement"
  const start = faith === "close"
    ? `Keep the melody, chord progression, bass line and drum pattern of this sketch intact on its ${tempo}. Replace the cheap synthesizer sounds with ${sound}.`
    : `Use this sketch as inspiration for mood, harmony and tempo${facts && ` (${facts})`} and develop it freely into ${sound}.`
  if (!vocals) return `${start} ${NO_VOCALS}`
  const sung = `${start} ${SUNG} ${VOICE[voice]}, following the main melody.`
  return lyrics.trim() ? `${sung} Sing exactly these lyrics in their original language.\nLyrics:\n${lyrics.trim()}` : `${sung} Write fitting lyrics.`
}
