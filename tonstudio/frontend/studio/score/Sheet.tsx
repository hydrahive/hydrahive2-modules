import { useCallback, useEffect, useId, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { SongScore } from "../../score/songScore"
import { loadOsmd, type DrawPage } from "./osmd"
import { position } from "../player"
import { SharedHint } from "./SharedHint"
import { SheetCursor } from "./sheetCursor"
import { SheetHand } from "./sheetHand"
import { useSheetTool } from "./sheetTool"
import { SheetView } from "./sheetView"
import { useSheetCursor } from "./useSheetCursor"
import { useSheetEdit } from "./useSheetEdit"

/** Beim Ziehen am Fenster erst neu zeichnen, wenn es ruht (ms) */
const CALM = 200

/** Ausgewählte Köpfe, im Bild gesetzt von pageHeads.ts. Auf Weiß 5,2 : 1 */
const CHOSEN = "[&_[data-chosen]]:fill-[#c2410c] [&_[data-chosen]]:stroke-[#c2410c] [&_[data-chosen]_*]:fill-[#c2410c] [&_[data-chosen]_*]:stroke-[#c2410c]"

/** Das Papier. Es ist in jedem Farbschema hell wie gedruckte Noten. `scope`: Spur oder Partitur, `title`: Titel über den Noten, `label`: für Vorleseprogramme */
export function Sheet({ scope, score, zoom, title, label }: { scope: string; score: SongScore; zoom: number; title: boolean; label: string }) {
  const { t } = useTranslation("tonstudio")
  const scroller = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), line = useRef<HTMLDivElement>(null), ghost = useRef<SVGSVGElement>(null)
  const pen = useSheetTool((s) => s.pen)
  const [draw, setDraw] = useState<DrawPage | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [made, setMade] = useState<{ view: SheetView; cursor: SheetCursor; hand: SheetHand } | null>(null)
  const [paused, setPaused] = useState(false)
  const [width, setWidth] = useState(0)
  const [busy, setBusy] = useState<number | null>(0)
  const keysId = useId()
  /** Ein Knopf verschwindet gleich: Ohne neuen Platz für den Fokus träfe die nächste Taste die Zeitachse, Entf löschte dort Blöcke. */
  const focusSheet = () => scroller.current?.focus({ preventScroll: true })

  // Der Knopf, der dieses Blatt geholt hat, ist weg. ScorePanel hält den Fokus so lange fest.
  useEffect(() => { if (document.activeElement === scroller.current?.closest("[data-score]")) focusSheet() }, [])

  useEffect(() => {
    let alive = true
    loadOsmd().then((ready) => { if (alive) setDraw(() => ready) }, () => {
      if (!alive) return
      // Das Blatt wird ausgeblendet, der Fokus bleibt im Reiter.
      const el = scroller.current
      if (el === document.activeElement) el?.closest<HTMLElement>("[data-score]")?.focus()
      setFailed(true)
    })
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
    const parts = { scroller: scroller.current!, host: host.current! }
    const view = new SheetView({ ...parts, stage: stage.current! }, draw, {
      busy: setBusy, broken: ({ from, to }) => t("score_broken", { from: from + 1, to }), moved: (fresh) => cursor.moved(fresh),
    })
    const cursor = new SheetCursor({ ...parts, cursor: line.current! }, view, position, setPaused)
    const hand = new SheetHand({ host: host.current!, ghost: ghost.current! }, view, cursor)
    setMade({ view, cursor, hand })
    return () => {
      hand.stop()
      view.stop()
      cursor.stop()
    }
  }, [draw, t])

  useEffect(() => {
    if (made && width > 0) void made.view.show(scope, score, { zoom: zoom / 100, width, title }, position())
  }, [made, scope, score, zoom, width, title])
  const { edit, said, say } = useSheetEdit(made?.view ?? null, made?.cursor ?? null, made?.hand ?? null, score)
  const onJump = useCallback((bar: number) => say(t("score_at_bar", { bar })), [say, t])
  const handle = useSheetCursor(made?.cursor ?? null, made?.view ?? null, made?.hand ?? null, edit, onJump)

  const state = failed ? "failed" : !draw ? "loading" : busy === null ? "ready" : "drawing"
  return (
    <div data-score-state={state} className="relative flex min-h-0 flex-1 flex-col">
      {failed && (
        <div role="alert" className="flex flex-wrap items-center justify-center gap-3 p-4 text-sm text-rose-200">
          {t("score_failed")}
          <CockpitButton onClick={() => { flushSync(() => { setFailed(false); setAttempt((n) => n + 1) }); focusSheet() }}>{t("score_retry")}</CockpitButton>
        </div>
      )}
      <div
        ref={scroller} role="region" aria-label={label} aria-describedby={keysId} aria-busy={state === "loading" || state === "drawing"} tabIndex={0} {...handle.scroller}
        style={{ scrollbarGutter: "stable" }}
        className={`relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff] ${failed ? "hidden" : ""}`}
      >
        <div ref={host} data-score-sheet onClick={handle.click} title={pen ? undefined : t("score_click")} data-pen={pen || undefined} className={`min-h-full ${pen ? "cursor-crosshair" : "cursor-pointer"} [&[data-dragging]]:cursor-grabbing [&[data-dragging]_[data-chosen]]:opacity-30 select-none rounded-[4px] bg-white text-black ${CHOSEN}`} />
        <div ref={line} data-score-cursor aria-hidden className="pointer-events-none invisible absolute left-0 top-0 -ml-px w-0.5 bg-[#0284c7]" />
        <svg ref={ghost} data-score-ghost aria-hidden className="pointer-events-none absolute left-0 top-0 h-px w-px overflow-visible" />
        {/* Hier misst und zeichnet die Bibliothek, bevor das Blatt an seinen Platz kommt. */}
        <div className="pointer-events-none invisible absolute left-0 top-0 h-0 overflow-hidden" aria-hidden><div ref={stage} style={{ width }} /></div>
      </div>
      <p id={keysId} hidden>{t("score_keys")}</p>
      <p aria-live="polite" data-score-said className="sr-only">{said}</p>
      <SharedHint score={score} />
      {paused && (
        <CockpitButton className="absolute bottom-3 left-4" tone="primary" title={t("follow_paused")} onClick={() => { focusSheet(); made?.cursor.resume() }}>{t("score_follow")}</CockpitButton>
      )}
      {(state === "loading" || state === "drawing") && (
        <p data-score-busy className="pointer-events-none absolute bottom-3 right-6 rounded-[4px] bg-[#163248] px-2 py-1 text-xs tabular-nums text-[#c8f2ff]">
          {state === "loading" ? t("score_loading") : t("score_drawing", { percent: Math.round((busy ?? 0) * 100) })}
        </p>
      )}
    </div>
  )
}
