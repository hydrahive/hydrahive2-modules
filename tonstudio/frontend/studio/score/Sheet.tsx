import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { SongScore } from "../../score/songScore"
import { loadOsmd, type DrawPage } from "./osmd"
import { SheetView } from "./sheetView"

/** Beim Ziehen am Fenster erst neu zeichnen, wenn es ruht (ms) */
const CALM = 200

/** Das Papier. Es ist in jedem Farbschema hell wie gedruckte Noten. `scope`: Spur oder Partitur, `label`: für Vorleseprogramme */
export function Sheet({ scope, score, zoom, label }: { scope: string; score: SongScore; zoom: number; label: string }) {
  const { t } = useTranslation("tonstudio")
  const scroller = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null)
  const [draw, setDraw] = useState<DrawPage | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [view, setView] = useState<SheetView | null>(null)
  const [width, setWidth] = useState(0)
  const [busy, setBusy] = useState<number | null>(0)

  useEffect(() => {
    let alive = true
    loadOsmd().then((ready) => { if (alive) setDraw(() => ready) }, () => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [attempt])

  useEffect(() => {
    const el = host.current!
    let timer = 0
    setWidth(el.clientWidth)
    const size = new ResizeObserver(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setWidth(el.clientWidth), CALM)
    })
    size.observe(el)
    return () => {
      window.clearTimeout(timer)
      size.disconnect()
    }
  }, [])

  useEffect(() => {
    if (!draw) return
    const made = new SheetView({ scroller: scroller.current!, host: host.current!, stage: stage.current! }, draw, {
      busy: setBusy, broken: ({ from, to }) => t("score_broken", { from: from + 1, to }),
    })
    setView(made)
    return () => made.stop()
  }, [draw, t])

  useEffect(() => {
    if (view && width > 0) void view.show(scope, score, zoom / 100, width)
  }, [view, scope, score, zoom, width])

  const state = failed ? "failed" : !draw ? "loading" : busy === null ? "ready" : "drawing"
  return (
    <div data-score-state={state} className="relative flex min-h-0 flex-1 flex-col">
      {failed && (
        <div role="alert" className="flex flex-wrap items-center justify-center gap-3 p-4 text-sm text-rose-200">
          {t("score_failed")}
          <CockpitButton onClick={() => { setFailed(false); setAttempt((n) => n + 1) }}>{t("score_retry")}</CockpitButton>
        </div>
      )}
      <div
        ref={scroller} role="region" aria-label={label} aria-busy={state === "loading" || state === "drawing"} tabIndex={0}
        style={{ scrollbarGutter: "stable" }}
        className={`relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff] ${failed ? "hidden" : ""}`}
      >
        <div ref={host} data-score-sheet className="min-h-full rounded-[4px] bg-white text-black" />
        {/* Hier misst und zeichnet die Bibliothek, bevor das Blatt an seinen Platz kommt. */}
        <div className="pointer-events-none invisible absolute left-0 top-0 h-0 overflow-hidden" aria-hidden><div ref={stage} style={{ width }} /></div>
      </div>
      {(state === "loading" || state === "drawing") && (
        <p data-score-busy className="pointer-events-none absolute bottom-3 right-6 rounded-[4px] bg-[#163248] px-2 py-1 text-xs tabular-nums text-[#c8f2ff]">
          {state === "loading" ? t("score_loading") : t("score_drawing", { percent: Math.round((busy ?? 0) * 100) })}
        </p>
      )}
    </div>
  )
}
