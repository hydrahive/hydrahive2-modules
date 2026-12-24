import { useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { CLIP_TEMPO, clipEnd, clipRuns, lengthOf, moveClips, setClipGain, setClipTempo, setFade, stepClipGain, suggestClipBars, tempoOf, trimEnd } from "../edit/clips"
import { stepClipTempo } from "../edit/clipTempo"
import type { Clip, Song } from "../types"
import { editSong } from "./blockActions"
import { fitBars } from "./clipActions"
import { Field } from "./Field"
import { clipWave } from "./timeline/clipWaves"

const parse = (text: string) => (/^[+-]?\d+([.,]\d+)?$/.test(text.trim()) ? Number(text.trim().replace(",", ".")) : null)
/** Eingabe in Prozent als Tempo-Faktor, `null` außerhalb der Grenzen */
export function parseTempo(text: string): number | null {
  const tempo = (parse(text) ?? NaN) / 100
  return tempo >= CLIP_TEMPO[0] && tempo <= CLIP_TEMPO[1] ? tempo : null
}
const MAX_BARS = 999
export const parseBars = (text: string): number | null => (/^\d{1,3}$/.test(text.trim()) && Number(text) > 0 ? Number(text) : null)
/** Vorschlag für alle ausgewählten Clips, `null`: Jeder hat einen anderen. */
export function commonBars(song: Song, ids: readonly string[]): number | null {
  const all = new Set(clipRuns(song, ids).map((run) => Math.min(MAX_BARS, suggestClipBars(song, run))))
  return all.size === 1 ? [...all][0] : null
}
export const durationOf = (source: string): number | undefined => { const w = clipWave(source); return w.state === "ready" ? w.wave.duration : undefined }

/** Werte der ausgewählten Audio-Clips in Sekunden und dB. Verschiedene Werte stehen als „verschieden“ da, eine Eingabe gilt für alle. */
export function ClipInspector({ clips, song }: { clips: Clip[]; song: Song }) {
  const { t, i18n } = useTranslation("tonstudio")
  const [typed, setTyped] = useState<number | null>(null)
  const ids = clips.map((c) => c.id), merge = `${ids[0]} ${ids.length}`
  const files = [...new Set(clips.map((c) => c.source_rel.split("/").pop() ?? ""))]
  const show = (n: number, digits: number) => (Math.round(n * 1000) / 1000 || 0).toLocaleString(i18n.language, { useGrouping: false, maximumFractionDigits: digits })
  const field = (label: string, value: (c: Clip) => number, digits: number) => {
    const same = clips.every((c) => Math.abs(value(c) - value(clips[0])) < 0.0005)
    return { label, value: same ? show(value(clips[0]), digits) : "", mixed: same ? undefined : t("mixed"), valid: (text: string) => parse(text) !== null }
  }
  /** Je Clip ein eigener Wert */
  const each = (song: Song, edit: (song: Song, clip: Clip) => Song) => clips.reduce(edit, song)
  const bars = typed ?? commonBars(song, ids)
  const by = (d: number, big: boolean) => d * (big ? 1 : 0.1)
  return (
    <>
      <div className="flex gap-2 text-xs text-[#9aa7bc]">
        <span className="w-24 shrink-0">{t("clip_file")}</span>
        <span data-clip-file className="min-w-0 flex-1 break-words text-[#e8eef8]">{files.length === 1 ? files[0] : t("mixed")}</span>
      </div>
      <Field
        {...field(t("clip_start"), (c) => c.t_start, 3)} hint={clips.length > 1 ? t("clip_start_group") : undefined}
        onCommit={(text) => editSong("clip_move", (s) => moveClips(s, ids, { seconds: Math.max(0, parse(text)!) - Math.min(...clips.map((c) => c.t_start)) }))}
        onStep={(d, big) => editSong("clip_move", (s) => moveClips(s, ids, { seconds: by(d, big) }), `clip-start ${merge}`)}
      />
      <Field
        {...field(t("clip_length"), lengthOf, 3)} hint={t("clip_length_hint")} valid={(text) => (parse(text) ?? 0) > 0}
        onCommit={(text) => editSong("clip_trim", (s) => each(s, (x, c) => trimEnd(x, [c.id], c.t_start + parse(text)! - clipEnd(c), durationOf)))}
        onStep={(d, big) => editSong("clip_trim", (s) => trimEnd(s, ids, by(d, big), durationOf), `clip-length ${merge}`)}
      />
      <Field
        {...field(t("clip_tempo"), (c) => tempoOf(c) * 100, 2)} hint={t("clip_tempo_hint")} valid={(text) => parseTempo(text) !== null}
        onCommit={(text) => editSong("clip_tempo", (s) => setClipTempo(s, ids, parseTempo(text)!))}
        onStep={(d, big) => editSong("clip_tempo", (s) => stepClipTempo(s, ids, d * (big ? 0.1 : 0.01)), `clip-tempo ${merge}`)}
      />
      <Field
        label={t("clip_bars")} value={bars === null ? "" : String(bars)} mixed={bars === null ? t("mixed") : undefined} hint={t("clip_bars_hint")} maxLength={3}
        valid={(text) => parseBars(text) !== null} onCommit={(text) => setTyped(parseBars(text))}
        onStep={(d, big) => setTyped(Math.min(MAX_BARS, Math.max(1, (bars ?? 1) + d * (big ? 4 : 1))))}
      />
      <CockpitButton className="self-end px-2 py-1 text-xs" title={t("clip_bars_hint")} onClick={() => fitBars(ids, bars ?? undefined)}>{t("clip_fit")}</CockpitButton>
      <Field
        {...field(t("clip_gain"), (c) => c.gain_db, 1)} onCommit={(text) => editSong("clip_gain", (s) => setClipGain(s, ids, parse(text)!))}
        onStep={(d, big) => editSong("clip_gain", (s) => stepClipGain(s, ids, d * (big ? 3 : 0.5)), `clip-gain ${merge}`)}
      />
      {(["fade_in", "fade_out"] as const).map((side) => (
        <Field
          key={side} {...field(t(`clip_${side}`), (c) => c[side], 3)} onCommit={(text) => editSong("clip_fade", (s) => setFade(s, ids, side, parse(text)!))}
          onStep={(d, big) => editSong("clip_fade", (s) => s.tracks.flatMap((x) => (x.kind === "audio" ? x.clips : [])).filter((c) => ids.includes(c.id)).reduce((x, c) => setFade(x, [c.id], side, c[side] + by(d, big)), s), `clip-${side} ${merge}`)}
        />
      ))}
    </>
  )
}
