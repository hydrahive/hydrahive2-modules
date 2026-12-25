// Ein Stil für „Einen Song bauen“: eine Song-Vorlage, in der jede Spur in jedem Teil etwas Passendes zu spielen hat. Was die Vorlage
// dort nicht vorsieht, liegt stumm bereit. Ein Feld an- oder auszuschalten heißt dann nur, Blöcke laut oder stumm zu stellen.
import { buildSong, type Template, type TemplateSection, type TemplateTrack } from "../templates/build"
import { BAR, barsOf, chordsOf, voicing } from "../templates/notation"
import { pitchClass } from "../edit/chordNames"
import type { SongDraft } from "../types"

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
const noteName = (pitch: number) => `${NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`
const barsIn = ({ chords, times = 1 }: TemplateSection) => barsOf(chords) * times
/** Akkorde Takt für Takt, mit allen Wiederholungen */
const chordBars = (s: TemplateSection) => Array.from({ length: s.times ?? 1 }, () => s.chords.trim().split(/\s+/)).flat()

/** Melodie für einen Teil ohne eigene: die eines anderen Teils mit denselben Akkorden, sonst ruhige Akkordtöne */
export function melodyFor(sections: readonly TemplateSection[], track: TemplateTrack, target: TemplateSection): string {
  const texts = sections.flatMap((s) => { const text = s.play[track.id]; return typeof text === "string" ? [{ text, chords: chordBars(s) }] : [] })
  const wanted = chordBars(target)
  for (const { text, chords } of texts) {
    const bars = text.split("|").map((bar) => bar.trim())
    const whole = bars.length === chords.length && bars.every((bar) => [...bar.matchAll(/:(\d+)/g)].reduce((n, m) => n + Number(m[1]), 0) === 16)
    if (whole && bars.length >= wanted.length && wanted.every((name, i) => name === chords[i])) return bars.slice(0, wanted.length).join(" | ")
  }
  const pitches = texts.flatMap(({ text }) => [...text.matchAll(/([A-G][#b]?)(\d):/g)].map(([, letter, octave]) => 12 * (Number(octave) + 1) + pitchClass(letter)))
  const low = Math.min(...pitches)
  return wanted.map((bar) => chordsOf(bar).map(({ name }, _, all) => {
    const [a, b, c] = voicing(name, low).map(noteName)
    return all.length === 1 ? `${a}:4 ${b}:4 ${c}:8` : `${a}:4 ${c}:4`
  }).join(" ")).join(" | ")
}

export function styleSong(template: Template, title: string, named: (name: string) => string): SongDraft {
  const { sections } = template
  const missing: { track: string; from: number; to: number }[] = []
  let at = 0
  const full = sections.map((section) => {
    const from = at
    at += barsIn(section) * BAR
    const play = { ...section.play }
    for (const track of template.tracks) {
      if (play[track.id] !== undefined) continue
      missing.push({ track: track.id, from, to: at })
      const other = sections.find((s) => s.play[track.id] !== undefined)!.play[track.id]
      play[track.id] = track.part === "melody" ? melodyFor(sections, track, section) : typeof other === "string" ? other : { beat: other.beat }
    }
    return { ...section, play }
  })
  const song = buildSong({ ...template, sections: full, tracks: template.tracks.map((t) => ({ ...t, name: named(t.name) })) }, title)
  return { ...song, tracks: song.tracks.map((t) => (t.kind !== "midi" ? t : {
    ...t, parts: t.parts.map((p) => (missing.some((m) => m.track === t.id && p.tick_start >= m.from && p.tick_start < m.to) ? { ...p, mute: true } : p)),
  })) }
}
