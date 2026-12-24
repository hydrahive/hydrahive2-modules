import { useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { audio } from "../player"
import { easeReduction, REDUCTION_MAX, reductionText } from "./reductionModel"

/** Text höchstens so oft, schneller könnte ihn niemand lesen */
const TEXT_MS = 100

/** Wie viel dB der Limiter gerade wegnimmt. Schreibt je Bild direkt in die Seite, ohne React. */
export function Reduction({ label, className = "" }: { label: string; className?: string }) {
  const { i18n } = useTranslation("tonstudio")
  const root = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = root.current!
    const [bar, text] = [el.querySelector<HTMLElement>("[data-reduction-bar]")!, el.querySelector<HTMLElement>("[data-reduction-text]")!]
    let [shown, last, written, frame] = [0, performance.now(), -Infinity, 0]
    const draw = (time: number) => {
      const next = easeReduction(shown, audio()?.engine.reduction() ?? 0, Math.max(0, time - last) / 1000)
      last = time
      if (next !== shown) bar.style.transform = `scaleX(${Math.min(1, -next / REDUCTION_MAX).toFixed(3)})`
      shown = next
      if (time - written >= TEXT_MS) {
        const words = reductionText(shown, i18n.language)
        if (text.textContent !== words) {
          written = time
          text.textContent = words
          el.setAttribute("aria-valuenow", (-shown).toFixed(1))
          el.setAttribute("aria-valuetext", `${words} dB`)
        }
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [i18n.language])
  return (
    <span ref={root} data-reduction role="meter" aria-label={label} title={label} aria-valuemin={0} aria-valuemax={REDUCTION_MAX} aria-valuenow={0} className={`flex ${className}`}>
      <span aria-hidden className="relative h-1.5 w-full overflow-hidden rounded-[2px] bg-[rgb(var(--hh-s-tief,13_20_32))]">
        <span data-reduction-bar className="absolute inset-0 origin-right scale-x-0 bg-amber-300" />
      </span>
      <span aria-hidden data-reduction-text className="whitespace-nowrap text-right tabular-nums text-[#e8eef8]" />
    </span>
  )
}
