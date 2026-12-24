import { Loader2 } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { tempoOf } from "../edit/clips"
import type { SampleStore } from "../engine/samples"
import type { Song } from "../types"
import { sampleRate, usePlayer } from "./player"
import { samplesFor } from "./samples"
import { useStudio } from "./store"

/** Kürzeres Rechnen bleibt unerwähnt, sonst blitzte der Hinweis nur auf. */
const QUIET_MS = 250

/** Der Song nur mit den Clips, die ein eigenes Tempo haben. `null`: Es gibt keine. */
export function onlyStretched(song: Song): Song | null {
  const tracks = song.tracks.flatMap((t) => (t.kind === "audio" && t.clips.some((c) => tempoOf(c) !== 1) ? [{ ...t, slots: undefined, clips: t.clips.filter((c) => tempoOf(c) !== 1) }] : []))
  return tracks.length > 0 ? { ...song, tracks } : null
}

/**
 * Rechnet gedehnte Clips schon vor dem Abspielen, im selben Vorrat wie die Wiedergabe. `busy` sagt, ob es noch dauert. Liefert das Aufhören.
 * Fehlt eine Datei, steht das schon im Clip, gemeldet wird hier nur, was beim Dehnen scheitert.
 */
export function prepareStretched(samples: SampleStore, song: Song, busy: (on: boolean) => void, failed: (error: unknown) => void): () => void {
  const own = onlyStretched(song)
  if (!own || samples.settled(own)) {
    busy(false)
    return () => undefined
  }
  let current = true
  samples.prune(song)          // Überholte Tempi rechnet niemand mehr zu Ende.
  const timer = setTimeout(() => busy(true), QUIET_MS)
  void samples.load(own).then((error) => {
    if (!current) return
    clearTimeout(timer)
    busy(false)
    if (error !== null && own.tracks.every((t) => t.kind !== "audio" || t.clips.every((c) => samples.get(c.source_rel)))) failed(error)
  })
  return () => { current = false; clearTimeout(timer) }
}

/** Kopfzeile der Zeitachse: Das Tempo eines Clips wird gerade gerechnet. */
export function ClipTempoStatus() {
  const { t } = useTranslation("tonstudio")
  const [busy, setBusy] = useState(false)
  const [clicked, setClicked] = useState(false)
  const song = useStudio((s) => s.song)
  const projectId = useStudio((s) => s.projectId)
  // Die Wiedergabe versucht beim Start Gescheitertes noch einmal.
  const playing = usePlayer((s) => s.state)
  useEffect(() => {
    if (!song || !onlyStretched(song)) return setBusy(false)
    const rate = sampleRate()
    if (rate > 0) return prepareStretched(samplesFor(projectId, rate), song, setBusy, (error) => usePlayer.setState({ error }))
    // Vor dem ersten Klick ist die Abtastrate unbekannt.
    const click = () => setClicked(true)
    document.addEventListener("click", click, { once: true })
    return () => document.removeEventListener("click", click)
  }, [song, projectId, playing, clicked])
  return (
    <span role="status" data-clip-tempo={busy ? "busy" : "idle"} className="flex items-center gap-1.5 text-xs text-[#c8f2ff]">
      {busy && <><Loader2 size={12} aria-hidden className="animate-spin motion-reduce:animate-none" />{t("clip_tempo_busy")}</>}
    </span>
  )
}
