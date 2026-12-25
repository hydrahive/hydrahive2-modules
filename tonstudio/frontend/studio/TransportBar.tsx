import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Loader2, Play, SkipBack, Square } from "lucide-react"
import { useEffect, useMemo, useRef } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { barAt, barBefore } from "../core/bars"
import { sectionAfter, sectionBefore, sectionStarts } from "../core/sections"
import { PPQ, tempoAt, tempoClock } from "../core/time"
import type { Song } from "../types"
import { songEnd } from "./facts"
import { failureText } from "./failure"
import { panic, position, seek, seekSounding, setClick, setLoop, toggle, usePlayer } from "./player"
import { RecordGroup } from "./record/RecordGroup"
import { useRecorder } from "./record/recorderState"
import { Slider } from "./Slider"
import { tap } from "./tapTempo"

const CLICK_MIN = -40
const CLICK_MAX = 6
/** Schmale Symbolknöpfe: Mit Abschnitten und Einspielen passte die Leiste sonst bei 1440 px nicht in eine Zeile. */
const ICON = "px-2"
const number = "tabular-nums text-[#e8eef8]"

/** Leertaste gehört dem, was gerade bedient wird. Regler brauchen sie nicht, dort startet und stoppt sie weiter. */
function spaceIsTaken(target: EventTarget | null): boolean {
  if (document.querySelector("[aria-modal='true']")) return true
  return target instanceof Element
    && target.closest("input:not([type=range]), textarea, select, button, a[href], summary, [contenteditable=true], [role=button]") !== null
}

/** Buchstaben gehören Eingabefeldern und Auswahllisten (dort springen sie zum Eintrag) */
function letterIsTaken(target: EventTarget | null): boolean {
  if (document.querySelector("[aria-modal='true']")) return true
  return target instanceof Element && target.closest("input:not([type=range]), textarea, select, [contenteditable=true]") !== null
}

/** 83,45 s → 1:23.4 */
function timeText(seconds: number): string {
  const tenths = Math.floor(seconds * 10 + 1e-6)
  const rest = tenths % 600
  return `${Math.floor(tenths / 600)}:${rest < 100 ? "0" : ""}${Math.floor(rest / 10)}.${rest % 10}`
}

/** Transportleiste: Start, Stopp, Springen, Position, Klick, Vorzähler und Loop. */
export function TransportBar({ song }: { song: Song }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { state, loading, loop, error, click } = usePlayer()
  const end = songEnd(song)
  const active = state !== "stopped" || loading
  // Ein leerer Song spielt nichts, aber aufnehmen lässt sich darin. Was schon läuft, muss sich immer stoppen lassen:
  // Pads spielen auch ohne einen einzigen Block im Song.
  const idle = useRecorder((s) => s.state === "off")
  const nothing = end === 0 && idle && !active
  const map = song.signature_map
  /** Auch ein Bereich, der im Lineal gezogen wurde */
  const looping = loop !== null

  useEffect(() => {
    const onSpace = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || spaceIsTaken(e.target)) return
      e.preventDefault()          // sonst scrollt die Seite
      if (!e.repeat && !nothing) toggle()
    }
    document.addEventListener("keydown", onSpace)
    return () => document.removeEventListener("keydown", onSpace)
  }, [nothing])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "t" || e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || letterIsTaken(e.target)) return
      tap(e.timeStamp)
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [])

  // Im Lauf ist der Taktstrich gleich wieder vorbei: einen Schlag lang gilt „zurück“ noch dem Takt davor
  const grace = state === "playing" ? PPQ : 0
  const back = () => seek(barBefore(map, position(), grace))
  const sections = useMemo(() => sectionStarts(song.sections, end), [song.sections, end])
  const nextSection = () => {
    const tick = sectionAfter(sections, position())
    if (tick !== null) seek(tick)
  }
  const gain = `${click.gainDb.toLocaleString(i18n.language, { signDisplay: "exceptZero" })} dB`

  return (
    <section data-transport aria-label={t("transport")} className="flex shrink-0 flex-col gap-2 rounded-[6px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-box,17_24_39))] px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div role="group" aria-label={t("transport_play_group")} className="flex flex-wrap gap-1">
          <CockpitButton className={ICON} disabled={nothing} aria-label={t("to_start")} title={t("to_start")} onClick={() => seekSounding(0)}><SkipBack size={14} aria-hidden /></CockpitButton>
          {sections.length > 0 && (
            <CockpitButton className={ICON} aria-label={t("section_back")} title={t("section_back")} onClick={() => seek(sectionBefore(sections, position(), grace))}><ChevronsLeft size={14} aria-hidden /></CockpitButton>
          )}
          <CockpitButton className={ICON} disabled={nothing} aria-label={t("bar_back")} title={t("bar_back")} onClick={back}><ChevronLeft size={14} aria-hidden /></CockpitButton>
          <CockpitButton
            tone="primary" disabled={nothing} className="flex w-24 items-center justify-center gap-1.5 px-2" onClick={toggle} data-play data-state={loading ? "loading" : state}
            title={t("play_hint")}
          >
            {active ? <Square size={12} aria-hidden fill="currentColor" /> : <Play size={12} aria-hidden fill="currentColor" />}
            {active ? t("stop") : t("play")}
          </CockpitButton>
          <CockpitButton className={ICON} disabled={nothing} aria-label={t("bar_next")} title={t("bar_next")} onClick={() => seek(barAt(map, position()).next)}><ChevronRight size={14} aria-hidden /></CockpitButton>
          {sections.length > 0 && (
            <CockpitButton className={ICON} aria-label={t("section_next")} title={t("section_next")} onClick={nextSection}><ChevronsRight size={14} aria-hidden /></CockpitButton>
          )}
          <CockpitButton
            disabled={end === 0 && !looping} aria-pressed={looping} tone={looping ? "primary" : "default"} title={t("loop_hint")}
            onClick={() => setLoop(looping ? null : { from: 0, to: end })}
          >
            {t("loop")}
          </CockpitButton>
          <CockpitButton tone="danger" title={t("panic_hint")} onClick={panic}>{t("panic")}</CockpitButton>
        </div>
        <RecordGroup song={song} taken={letterIsTaken} />
        <Position song={song} />
        {/* Beim Drücken, nicht beim Loslassen: Das ist der Schlag. Ein Klick ohne Zeiger kommt von der Tastatur. */}
        <CockpitButton
          title={t("tap_hint")} onPointerDown={(e) => { if (e.button === 0) tap(e.timeStamp) }}
          onClick={(e) => { if (e.detail === 0) tap(e.timeStamp) }}
        >
          {t("tap")}
        </CockpitButton>
        <div role="group" aria-label={t("click")} className="flex items-center gap-2">
          <CockpitButton aria-pressed={click.on} tone={click.on ? "primary" : "default"} title={t("click_hint")} onClick={() => setClick({ on: !click.on })}>
            {t("click")}
          </CockpitButton>
          <Slider
            label={t("click_gain")} value={click.gainDb} min={CLICK_MIN} max={CLICK_MAX} step={1} reset={0}
            spoken={gain} shown={gain} hint={t("gain_hint")} className="w-14" onChange={(gainDb) => setClick({ gainDb })}
          />
          <label className="flex items-center gap-1 text-xs text-[#9aa7bc]">{t("count_in")}
            <select
              value={click.countInBars} onChange={(e) => setClick({ countInBars: Number(e.target.value) as 0 | 1 | 2 })}
              className="rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-1.5 py-1 text-xs text-[#e8eef8]"
            >
              <option value={0}>{t("count_in_off")}</option>
              <option value={1}>{t("count_in_bars", { count: 1 })}</option>
              <option value={2}>{t("count_in_bars", { count: 2 })}</option>
            </select>
          </label>
        </div>
        <span role="status" className="flex items-center gap-1.5 text-xs text-[#c8f2ff]">
          {loading && <><Loader2 size={14} aria-hidden className="animate-spin" />{t("sounds_loading")}</>}
          {state === "counting" && t("counting")}
        </span>
      </div>
      {error !== null && (
        <p role="alert" className="flex items-center gap-3 rounded-[4px] border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
          <span className="min-w-0 flex-1 break-words">{failureText(error, i18n.language, t("offline"))}</span>
          <CockpitButton onClick={() => usePlayer.setState({ error: null })}>{t("close")}</CockpitButton>
        </p>
      )}
    </section>
  )
}

/** Position, Zeit, Tempo und Takt. Schreibt je Bild direkt in die Seite, ohne React. Im Stillstand läuft nichts. */
function Position({ song }: { song: Song }) {
  const { t, i18n } = useTranslation("tonstudio")
  const running = usePlayer((s) => s.state === "playing")
  const jumps = usePlayer((s) => s.jumps)
  const clock = useMemo(() => tempoClock(song.tempo_map), [song.tempo_map])
  const place = useRef<HTMLElement>(null)
  const time = useRef<HTMLElement>(null)
  const tempo = useRef<HTMLElement>(null)
  const meter = useRef<HTMLElement>(null)

  useEffect(() => {
    let frame = 0
    const write = (to: { current: HTMLElement | null }, text: string) => {
      if (to.current && to.current.textContent !== text) to.current.textContent = text
    }
    const draw = () => {
      const tick = position()
      const at = barAt(song.signature_map, tick)
      write(place, `${at.bar}.${at.beat}.${String(at.tick).padStart(3, "0")}`)
      write(time, timeText(clock.toSeconds(tick)))
      write(tempo, `${tempoAt(song.tempo_map, tick).toLocaleString(i18n.language, { maximumFractionDigits: 2 })} BPM`)
      write(meter, `${at.signature.num}/${at.signature.den}`)
      if (running) frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [song.signature_map, song.tempo_map, clock, running, jumps, i18n.language])

  return (
    <dl className="flex items-baseline gap-3">
      <div><dt className="sr-only">{t("position_bars")}</dt><dd ref={place} data-position title={t("position_bars")} className={`${number} min-w-[84px] text-lg font-black`} /></div>
      <div><dt className="sr-only">{t("position_time")}</dt><dd ref={time} title={t("position_time")} className={`${number} min-w-12 text-sm`} /></div>
      <div><dt className="sr-only">{t("fact_tempo")}</dt><dd ref={tempo} title={t("fact_tempo")} className={`${number} min-w-[70px] text-sm`} /></div>
      <div><dt className="sr-only">{t("fact_signature")}</dt><dd ref={meter} title={t("fact_signature")} className={`${number} text-sm`} /></div>
    </dl>
  )
}
