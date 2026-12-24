import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { inScale, type Scale } from "../../edit/scales"
import type { MidiTrack } from "../../types"
import { rowName } from "../beat/drumNames"
import { useRowSamples } from "../beat/rowSamples"
import { touchVelocity } from "../pads/padModel"
import { pitchName, VELOCITY } from "../piano/roll"
import { heardAt } from "../player"
import { playIn, watchPlayed } from "../record/playIn"
import { GREEN, padPitches, type NoteLayout } from "./deviceModel"
import { strike } from "./lightShow"
import { PadGrid, type PadLook } from "./PadGrid"

const ACCENT = 127
/** Wie beim Launchpad X: Leiter blau, Grundton lila, Schlagzeug gelb */
const [BLUE, PURPLE, YELLOW] = ["#3f7dff", "#b45cff", "#ffd23f"]

/** Die 64 Pads spielen eine Spur. `scale` gilt für die geschriebenen Töne, also ohne das Transponieren der Spur. Mit `key` je Spur benutzen. */
export function NotePads({ track, layout, first, scale }: { track: MidiTrack; layout: NoteLayout; first: number; scale: Scale }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { id } = track
  const pitches = useMemo(() => padPitches(layout, first, scale), [layout, first, scale])
  const [lit, setLit] = useState<ReadonlySet<number>>(new Set())
  /** Ton je Finger und Taste: Wer beim Halten blättert, lässt trotzdem den richtigen los. */
  const down = useRef(new Map<string | number, number>())
  const share = useRef<number | null>(null)
  const samples = useRowSamples(track)
  const drums = layout === "drums"
  const colorOf = (pitch: number) => (drums ? YELLOW : (pitch - scale.root) % 12 === 0 ? PURPLE : inScale(scale, pitch) ? BLUE : null)
  /** Zuletzt gedrücktes Pad: Von dort geht das Licht aus, auch wenn sein Ton noch auf einem anderen liegt. */
  const pressed = useRef<number | null>(null)
  const shine = useRef<(pitch: number) => void>(() => undefined)
  useEffect(() => {
    shine.current = (pitch) => {
      const pad = pressed.current !== null && pitches[pressed.current] === pitch ? pressed.current : pitches.lastIndexOf(pitch)
      if (pad >= 0) strike(pad, colorOf(pitch))
    }
  })
  // Alles, was auf der Spur gespielt wird: Pads, Klaviatur, PC-Tasten und MIDI-Geräte
  useEffect(() => watchPlayed((trackId, pitch, on) => {
    if (trackId !== id) return
    if (on) shine.current(pitch)
    setLit((now) => new Set(on ? [...now, pitch] : [...now].filter((p) => p !== pitch)))
  }), [id])

  const lift = useCallback((from: string | number, stamp?: number) => {
    const pitch = down.current.get(from)
    if (pitch === undefined) return
    down.current.delete(from)
    // Derselbe Ton liegt chromatisch auf zwei Pads: Er klingt, bis auch das andere los ist.
    if (![...down.current.values()].includes(pitch)) playIn(id, { type: "off", pitch, time: heardAt(stamp) })
  }, [id])
  useEffect(() => {
    const held = down.current
    return () => { for (const from of [...held.keys()]) lift(from) }
  }, [lift])

  function hit(pad: number, from: string | number, stamp: number, loud: boolean) {
    const pitch = pitches[pad]
    const touched = share.current
    share.current = null
    if (pitch === null) return
    down.current.set(from, pitch)
    pressed.current = pad
    playIn(id, { type: "on", pitch, velocity: loud ? ACCENT : touched === null ? VELOCITY : touchVelocity(touched), time: heardAt(stamp) })
    pressed.current = null
  }
  const looks = pitches.map((pitch): PadLook => {
    if (pitch === null) return { color: null, name: t("launch_no_note"), off: true }
    const name = drums ? samples(pitch).sample ?? rowName(pitch, true, i18n.language) : pitchName(pitch + track.transpose)
    return { color: lit.has(pitch) ? GREEN : colorOf(pitch), name: t("pad_play", { name }), text: name, dim: drums && !lit.has(pitch) && (pitch < 35 || pitch > 81) && !samples(pitch).sample }
  })
  return <PadGrid notes label={t("launch_notes")} looks={looks} hit={hit} lift={lift} onTouch={(at) => { share.current = at }} />
}
