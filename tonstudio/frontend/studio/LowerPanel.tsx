import { ChevronDown, ChevronUp } from "lucide-react"
import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import { useTranslation } from "react-i18next"
import { fitLower, LOWER_DEFAULT, LOWER_MIN, lowerMax, parseLower } from "./lowerHeight"
import { recall, remember } from "./memory"
import { useWide } from "./wide"

export const LOWER_TABS = ["piano", "beat", "list", "score", "mixer", "produce"] as const
type LowerTab = (typeof LOWER_TABS)[number]
/** Diese brauchen Platz. Mischen und Produzieren soll später auch auf kleinen Bildschirmen gehen. */
const EDITORS: readonly LowerTab[] = ["piano", "beat", "list", "score"]
const KEY_STEP = 20

const focus = "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]"

/**
 * Unteres Feld mit den Reitern der Editoren. Noch gibt es keinen davon: Jeder Reiter sagt, was dort hinkommt, und das
 * Feld beginnt eingeklappt, damit es bis dahin keinen Platz nimmt.
 */
export function LowerPanel() {
  const { t } = useTranslation("tonstudio")
  const wide = useWide()
  const [open, setOpen] = useState(() => recall("lower") === "open")
  const [tab, setTab] = useState<LowerTab>(() => LOWER_TABS.find((x) => x === recall("lower-tab")) ?? "piano")
  const [height, setHeight] = useState(() => parseLower(recall("lower-height")))
  const [space, setSpace] = useState(window.innerHeight)
  const tabs = useRef<HTMLDivElement>(null)
  /** Unterkante des Felds beim Anfassen (Fenster) */
  const drag = useRef<number | null>(null)
  const shown = fitLower(height, space)

  useEffect(() => {
    const resize = () => setSpace(window.innerHeight)
    window.addEventListener("resize", resize)
    return () => window.removeEventListener("resize", resize)
  }, [])

  function show(next: boolean) {
    remember("lower", next ? "open" : "closed")
    setOpen(next)
  }
  function pick(next: LowerTab) {
    remember("lower-tab", next)
    setTab(next)
    show(true)
  }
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
    pick(LOWER_TABS[next])
    tabs.current?.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus()
  }

  function sizeKeys(e: KeyboardEvent) {
    const { key } = e
    const next = { ArrowUp: shown + KEY_STEP, ArrowDown: shown - KEY_STEP, Home: LOWER_MIN, End: lowerMax(space) }[key]
    if (next === undefined) return
    e.preventDefault()
    size(next)
  }

  const Icon = open ? ChevronDown : ChevronUp
  const toggleName = open ? t("lower_close") : t("lower_open")
  const small = !wide && EDITORS.includes(tab)
  return (
    <section
      aria-label={t("lower")} style={open && wide ? { height: shown } : undefined}
      className="relative flex shrink-0 flex-col overflow-hidden rounded-[6px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-box,23_32_48))]"
    >
      {open && wide && (
        <div
          role="separator" tabIndex={0} aria-orientation="horizontal" aria-label={t("lower_height")} title={t("lower_height_hint")}
          aria-valuemin={LOWER_MIN} aria-valuemax={lowerMax(space)} aria-valuenow={shown}
          className={`absolute inset-x-0 top-0 z-[1] h-2 cursor-ns-resize touch-none hover:bg-[#69d7ff]/40 ${focus}`}
          onKeyDown={sizeKeys} onDoubleClick={() => size(LOWER_DEFAULT)}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = e.clientY + shown
          }}
          onPointerMove={(e) => { if (drag.current !== null) size(drag.current - e.clientY) }}
          onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}
        />
      )}
      <div className="flex shrink-0 items-center gap-2 bg-[rgb(var(--hh-s-kopf,31_42_61))] px-2 pb-1 pt-2">
        <div ref={tabs} role="tablist" aria-label={t("lower")} className="flex min-w-0 flex-1 gap-1 overflow-x-auto" onKeyDown={tabKeys}>
          {LOWER_TABS.map((id) => (
            <button
              key={id} type="button" role="tab" id={`lower-tab-${id}`} aria-selected={open && tab === id} aria-controls={open ? "lower-content" : undefined} tabIndex={tab === id ? 0 : -1}
              onClick={() => pick(id)}
              className={`shrink-0 rounded-[4px] px-2.5 py-1 text-xs font-bold ${focus} ${open && tab === id ? "bg-[#163248] text-[#c8f2ff]" : "text-[#9aa7bc] hover:text-[#e8eef8]"}`}
            >{t(`lower_${id}`)}</button>
          ))}
        </div>
        <button
          type="button" aria-expanded={open} aria-label={toggleName} title={toggleName} onClick={() => show(!open)}
          className={`shrink-0 rounded-[4px] p-1 text-[#9aa7bc] hover:text-[#e8eef8] ${focus}`}
        ><Icon size={16} aria-hidden /></button>
      </div>
      {open && (
        <div id="lower-content" role="tabpanel" aria-labelledby={`lower-tab-${tab}`} className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-4 text-center">
          <div className="max-w-xl">
            <p className="text-sm font-black text-[#e8eef8]">{t("lower_later", { name: t(`lower_${tab}`) })}</p>
            <p className="mt-1 text-sm text-[#9aa7bc]">{t(`lower_about_${tab}`)}</p>
            {small && <p className="mt-2 text-sm text-[#c8f2ff]">{t("small_editor")}</p>}
          </div>
        </div>
      )}
    </section>
  )
}
