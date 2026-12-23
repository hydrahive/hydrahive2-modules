import { AudioWaveform } from "lucide-react"
import { memo, useMemo } from "react"
import { useTranslation } from "react-i18next"
import { ACCENT, setRowMute, setRowSolo } from "./beatActions"
import { focus, LINES, NAME_PX, ROW_PX } from "./beatLook"
import { readCells, type Mark } from "./beatModel"
import type { SwingSpot } from "./RowSwing"

interface RowProps {
  patternId: string
  pitch: number
  name: string
  color: string
  steps: number
  /** Siehe `rowCells` */
  cells: string
  /** Siehe `stepMarks`, als JSON */
  marks: string
  mute: boolean
  solo: boolean
  /** Eigener Swing der Zeile, sonst gilt der des Rasters */
  swing: number | undefined
  /** Schweigt: stumm, oder eine andere Zeile steht auf Solo */
  quiet: boolean
  /** Ihre Werte stehen in der Leiste darunter. */
  chosen: boolean
  /** Name des eigenen Samples */
  sample: string | undefined
  /** Die Datei dazu gibt es nicht mehr. */
  lost: boolean
  onSound: (pitch: number) => void
  onSwing: (spot: SwingSpot) => void
}

const toggle = `h-5 shrink-0 rounded-[4px] border text-[10px] font-black ${focus}`
const off = "border-[rgb(var(--hh-s-rand,42_54_75))] text-[#9aa7bc] hover:text-[#e8eef8]"

/** Nur Texte, Zahlen und Schalter als Eigenschaften: So zeichnet React beim Malen allein die Zeile, die sich ändert. */
export const BeatRow = memo(function BeatRow({ patternId, pitch, name, color, steps, cells, marks, mute, solo, swing, quiet, chosen, sample, lost, onSound, onSwing }: RowProps) {
  const { t } = useTranslation("tonstudio")
  const lines = useMemo(() => JSON.parse(marks) as Mark[], [marks])
  const percent = swing === undefined ? null : Math.round(swing * 100)
  const swingName = percent === null ? t("beat_row_swing_grid", { name }) : t("beat_row_swing_own", { name, percent })
  const listen = quiet && !mute ? `${t("beat_listen", { name })} (${t("quiet_solo")})` : t("beat_listen", { name })
  const about = sample === undefined ? undefined : lost ? t("beat_row_sample_lost", { name }) : t("beat_row_sample", { name, sample })
  return (
    <div role="row" aria-current={chosen || undefined} data-pitch={pitch} data-quiet={quiet || undefined} data-pad={sample === undefined ? undefined : lost ? "lost" : "ok"} className="flex border-b border-[rgb(var(--hh-s-box,23_32_48))]" style={{ height: ROW_PX }}>
      <div className={`sticky left-0 z-[2] flex shrink-0 items-center bg-[rgb(var(--hh-s-box,23_32_48))] ${chosen ? "shadow-[inset_3px_0_0_#69d7ff]" : ""}`} style={{ width: NAME_PX }}>
        <div role="rowheader" className="h-full min-w-0 flex-1">
          <button
            type="button" aria-label={about} title={about ? `${about}. ${listen}` : listen} onClick={() => onSound(pitch)}
            className={`block h-full w-full truncate px-2 text-left text-xs font-bold hover:bg-[#69d7ff]/15 ${quiet ? "text-[#9aa7bc] opacity-60" : chosen ? "text-[#c8f2ff]" : "text-[#e8eef8]"} ${focus}`}
          >
            {sample === undefined ? name : (
              <>
                <span className={`flex items-center gap-1 text-[11px] leading-[13px] ${lost ? "text-[#fbbf24]" : "text-[#69d7ff]"}`}><AudioWaveform size={10} aria-hidden className="shrink-0" /><span className="min-w-0 truncate">{lost && "⚠ "}{sample}</span></span>
                <span className="block truncate text-[9px] font-normal leading-[11px] text-[#9aa7bc]">{name}</span>
              </>
            )}
          </button>
        </div>
        <div role="gridcell" className="flex shrink-0 gap-0.5 pr-1">
          <button
            type="button" aria-pressed={mute} aria-label={t("mute", { name })} title={t("mute", { name })} onClick={() => setRowMute(patternId, pitch, !mute)}
            className={`${toggle} w-5 ${mute ? "border-amber-300/60 bg-amber-300/20 text-amber-200" : off}`}
          >M</button>
          <button
            type="button" aria-pressed={solo} aria-label={t("solo", { name })} title={t("solo", { name })} onClick={() => setRowSolo(patternId, pitch, !solo)}
            className={`${toggle} w-5 ${solo ? "border-emerald-300/60 bg-emerald-300/20 text-emerald-200" : off}`}
          >S</button>
          <button
            type="button" aria-haspopup="dialog" aria-label={swingName} title={swingName} onClick={(e) => onSwing({ patternId, pitch, anchor: { current: e.currentTarget } })}
            className={`${toggle} w-6 tabular-nums ${percent === null ? off : "border-[#69d7ff]/60 bg-[#69d7ff]/20 text-[#c8f2ff]"}`}
          >{percent ?? "Sw"}</button>
        </div>
      </div>
      {readCells(cells, steps).map(({ velocity, off: aside, chance, roll }, i) => {
        const place = aside < 0 ? t("beat_early") : aside > 0 ? t("beat_late") : ""
        const special = [velocity === ACCENT && t("beat_accent"), chance < 100 && t("beat_chance", { percent: chance }), roll > 1 && t("beat_roll", { count: roll }), place].filter(Boolean).join(" ")
        const label = velocity > 0 ? t("beat_cell_on", { name, step: i + 1, velocity }) : t("beat_cell", { name, step: i + 1 })
        return (
          <div
            key={i} role="gridcell" aria-selected={velocity > 0} aria-label={special ? `${label}. ${special}` : label} title={special || undefined} data-step={i} tabIndex={chosen && i === 0 ? 0 : -1} data-off={aside || undefined}
            data-accent={velocity === ACCENT || undefined} className={`relative min-w-0 flex-1 cursor-pointer touch-pan-y border-l p-px outline-none hover:bg-[#69d7ff]/20 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#69d7ff] ${LINES[lines[i]?.kind ?? ""]} ${lines[i]?.even ? "bg-white/[0.07]" : ""}`}
          >
            <div className={`relative h-full overflow-hidden rounded-[3px] bg-white/[0.06] ${quiet ? "opacity-35" : ""}`}>
              {velocity > 0 && <div className="h-full rounded-[3px]" style={{ backgroundColor: color, opacity: 0.25 + (0.75 * velocity) / 127 }} />}
              {velocity === ACCENT && <span aria-hidden className="absolute inset-0 rounded-[3px] border-2 border-white" />}
              {roll > 1 && <span aria-hidden className="absolute right-0.5 top-0.5 rounded-[2px] bg-black/70 px-0.5 text-[9px] font-black leading-[11px] text-white">{roll}</span>}
              {chance < 100 && <span aria-hidden className="absolute inset-x-0.5 bottom-0.5 h-1 rounded-full bg-black/70"><span className="block h-full rounded-full bg-white" style={{ width: `${chance}%` }} /></span>}
            </div>
            {aside !== 0 && <span aria-hidden className={`absolute inset-y-1 w-[3px] rounded-full bg-white ${aside < 0 ? "left-0.5" : "right-0.5"}`} />}
          </div>
        )
      })}
    </div>
  )
})
