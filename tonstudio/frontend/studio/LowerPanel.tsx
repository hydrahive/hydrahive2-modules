import { ChevronDown, ChevronUp, Maximize2, Minimize2 } from "lucide-react"
import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import { useTranslation } from "react-i18next"
import { AutomationPanel } from "./automation/AutomationPanel"
import { BeatEditor } from "./beat/BeatEditor"
import { fitLower, LOWER_DEFAULT, LOWER_MIN, lowerMax, parseLower } from "./lowerHeight"
import { CAN_BE_BIG, EDITORS, LOWER_TABS, pickLower, setBig, showLower, useLower, type LowerTab } from "./lowerStore"
import { LaunchPanel } from "./launch/LaunchPanel"
import { EventList } from "./list/EventList"
import { recall, remember } from "./memory"
import { MixerPanel } from "./mixer/MixerPanel"
import { PianoRoll } from "./piano/PianoRoll"
import { ProducePanel } from "./produce/ProducePanel"
import type { TimelineController } from "./timeline/controller"
import { useWide } from "./wide"

/** Diese brauchen Platz. Mischen und Produzieren soll später auch auf kleinen Bildschirmen gehen. */
const NEED_SPACE: readonly LowerTab[] = ["piano", "beat", "list", "score", "automation"]
const KEY_STEP = 20

const focus = "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]"

/**
 * Unteres Feld mit den Reitern der Editoren. Fertig sind Pianorolle, Beatcomputer, Liste, Launchpad, Mischpult, Automation und Produzieren, die übrigen Reiter sagen, was dort hinkommt.
 * Das Feld beginnt eingeklappt, ein Doppelklick auf einen Block öffnet es.
 */
export function LowerPanel({ controller }: { controller: TimelineController }) {
  const { t } = useTranslation("tonstudio")
  const wide = useWide()
  const { open, tab, big: wanted } = useLower()
  const big = wanted && open && wide
  /** Hier zeigt der Editor seine Werkzeuge, neben den Reitern: So bleibt die Höhe den Noten. */
  const [tools, setTools] = useState<HTMLDivElement | null>(null)
  const panel = useRef<HTMLElement>(null)
  const [height, setHeight] = useState(() => parseLower(recall("lower-height")))
  const [space, setSpace] = useState(window.innerHeight)
  const tabs = useRef<HTMLDivElement>(null)
  /** Unterkante des Felds beim Anfassen (Fenster) */
  const drag = useRef<number | null>(null)
  const shown = fitLower(height, space)
  /** Höhe auf dem Bildschirm: In niedrigen Fenstern behält die Zeitachse ihren Mindestplatz, das Feld wird kleiner als gewünscht. */
  const [real, setReal] = useState(shown)
  const top = real < shown ? real : lowerMax(space)

  useEffect(() => {
    const resize = () => setSpace(window.innerHeight)
    window.addEventListener("resize", resize)
    return () => window.removeEventListener("resize", resize)
  }, [])

  useEffect(() => {
    const el = panel.current!
    const size = new ResizeObserver(() => setReal(el.offsetHeight))
    size.observe(el)
    return () => size.disconnect()
  }, [])

  function size(next: number) {
    const fitted = fitLower(next, space)
    remember("lower-height", `${fitted}`)
    setHeight(fitted)
  }

  function tabKeys(e: KeyboardEvent) {
    const { key } = e
    const now = LOWER_TABS.indexOf(tab)
    const last = LOWER_TABS.length - 1
    const next = { ArrowRight: now === last ? 0 : now + 1, ArrowLeft: now === 0 ? last : now - 1, Home: 0, End: last }[key]
    if (next === undefined) return
    e.preventDefault()
    pickLower(LOWER_TABS[next])
    tabs.current?.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus()
  }

  function sizeKeys(e: KeyboardEvent) {
    const { key } = e
    const next = { ArrowUp: real + KEY_STEP, ArrowDown: real - KEY_STEP, Home: LOWER_MIN, End: top }[key]
    if (next === undefined) return
    e.preventDefault()
    size(next)
  }

  const Icon = open ? ChevronDown : ChevronUp
  const toggleName = open ? t("lower_close") : t("lower_open")
  const small = !wide && NEED_SPACE.includes(tab)
  const ready = EDITORS.includes(tab) || tab === "automation"
  return (
    <section
      ref={panel} aria-label={t("lower")} style={open && wide && !big ? { height: shown, minHeight: LOWER_MIN } : undefined}
      className={`relative flex ${big ? "min-h-0 flex-1" : open && wide ? "" : "shrink-0"} flex-col overflow-hidden rounded-[6px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-box,23_32_48))]`}
    >
      {open && wide && !big && (
        <div
          role="separator" tabIndex={0} aria-orientation="horizontal" aria-label={t("lower_height")} title={t("lower_height_hint")}
          aria-valuemin={LOWER_MIN} aria-valuemax={top} aria-valuenow={real}
          className={`absolute inset-x-0 top-0 z-[1] h-2 cursor-ns-resize touch-none select-none hover:bg-[#69d7ff]/40 ${focus}`}
          onKeyDown={sizeKeys} onDoubleClick={() => size(LOWER_DEFAULT)}
          // Sonst markiert der Doppelklick Text, und das nächste Ziehen zöge die Markierung statt des Griffs.
          onMouseDown={(e) => { if (e.detail > 1) e.preventDefault() }}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = e.clientY + real
          }}
          onPointerMove={(e) => { if (drag.current !== null) size(drag.current - e.clientY) }}
          onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}
        />
      )}
      {/* Automation: Ein Klick neben die Knöpfe behält den Fokus hier, sonst träfe Entf die Blöcke im Song. */}
      <div data-editor-head={open && ready && wide ? "" : undefined} tabIndex={open && wide && tab === "automation" ? -1 : undefined} className="outline-none flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 bg-[rgb(var(--hh-s-kopf,31_42_61))] px-2 pb-1 pt-2">
        <div ref={tabs} role="tablist" aria-label={t("lower")} className={`flex min-w-0 gap-0.5 overflow-x-auto min-[1800px]:gap-1 ${open && wide ? "" : "flex-1"}`} onKeyDown={tabKeys}>
          {/* Eng, solange der Platz knapp ist: Sonst brechen die Werkzeuge daneben um und nehmen den Noten die Höhe. */}
          {LOWER_TABS.map((id) => (
            <button
              key={id} type="button" role="tab" id={`lower-tab-${id}`} aria-selected={open && tab === id} aria-controls={open ? "lower-content" : undefined} tabIndex={tab === id ? 0 : -1}
              onClick={() => pickLower(id)}
              className={`shrink-0 rounded-[4px] px-1.5 py-1 text-xs font-bold min-[1800px]:px-2.5 ${focus} ${open && tab === id ? "bg-[#163248] text-[#c8f2ff]" : "text-[#9aa7bc] hover:text-[#e8eef8]"}`}
            >{t(`lower_${id}`)}</button>
          ))}
        </div>
        {open && wide && <div ref={setTools} className="order-last flex min-w-0 grow justify-end min-[1280px]:order-none min-[1280px]:w-0" />}
        {open && wide && CAN_BE_BIG.includes(tab) && (
          <button
            type="button" aria-pressed={big} aria-label={t("lower_big")} title={t("lower_big_hint")} onClick={() => setBig(!big)}
            className={`ml-auto shrink-0 rounded-[4px] p-1 text-[#9aa7bc] hover:text-[#e8eef8] ${focus}`}
          >{big ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}</button>
        )}
        <button
          type="button" aria-expanded={open} aria-label={toggleName} title={toggleName} onClick={() => showLower(!open)}
          className={`shrink-0 rounded-[4px] p-1 text-[#9aa7bc] hover:text-[#e8eef8] ${focus}`}
        ><Icon size={16} aria-hidden /></button>
      </div>
      {open && ready && wide && (
        <div id="lower-content" role="tabpanel" aria-labelledby={`lower-tab-${tab}`} className="flex min-h-0 flex-1 flex-col">
          {tab === "automation" ? <AutomationPanel controller={controller} tools={tools} /> : tab === "beat" ? <BeatEditor tools={tools} /> : tab === "list" ? <EventList tools={tools} /> : <PianoRoll tools={tools} />}
        </div>
      )}
      {open && tab === "produce" && <div id="lower-content" role="tabpanel" aria-labelledby="lower-tab-produce" className="flex min-h-0 flex-1 flex-col"><ProducePanel /></div>}
      {open && tab === "launch" && <div id="lower-content" role="tabpanel" aria-labelledby="lower-tab-launch" className="flex min-h-0 flex-1 flex-col"><LaunchPanel /></div>}
      {open && tab === "mixer" && <div id="lower-content" role="tabpanel" aria-labelledby="lower-tab-mixer" className="flex min-h-0 flex-1 flex-col"><MixerPanel tools={tools} /></div>}
      {open && !(ready && wide) && tab !== "produce" && tab !== "launch" && tab !== "mixer" && (
        <div id="lower-content" role="tabpanel" aria-labelledby={`lower-tab-${tab}`} className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-4 text-center">
          <div className="max-w-xl">
            <p className="text-sm font-black text-[#e8eef8]">{ready ? t(`lower_${tab}`) : t("lower_later", { name: t(`lower_${tab}`) })}</p>
            <p className="mt-1 text-sm text-[#9aa7bc]">{t(`lower_about_${tab}`)}</p>
            {small && <p className="mt-2 text-sm text-[#c8f2ff]">{tab === "piano" ? t("piano_small") : tab === "beat" ? t("beat_small") : tab === "list" ? t("list_small") : tab === "automation" ? t("automation_small") : t("small_editor")}</p>}
          </div>
        </div>
      )}
    </section>
  )
}
