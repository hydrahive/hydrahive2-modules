import { useTranslation } from "react-i18next"
import type { AllEffects } from "../../edit/effectModel"
import { sampleRate } from "../player"
import { eqDb, filterDb, hzPlace, placeHz } from "./fxCurve"

const [WIDTH, HEIGHT, POINTS] = [300, 64, 150]
const MARKS = [[100, "100"], [1000, "1k"], [10000, "10k"]] as const
type Props = { name: "filter"; value: AllEffects["filter"] } | { name: "eq"; value: AllEffects["eq"] }

/** Frequenzgang als Bild. Die Zahlen daneben sagen Vorlesern dasselbe, deshalb hat es nur einen Namen. */
export function FxCurve(props: Props) {
  const { t } = useTranslation("tonstudio")
  const { name, value } = props
  // Der EQ zeigt ±24 dB, der Filter fällt weit ab.
  const [top, bottom] = name === "eq" ? [24, -24] : [26, -42]
  const y = (db: number) => ((top - Math.max(bottom - 6, Math.min(top, db))) / (top - bottom)) * HEIGHT
  const rate = sampleRate()
  const line = Array.from({ length: POINTS + 1 }, (_, i) => {
    const hz = placeHz(i / POINTS)
    const db = props.name === "eq" ? eqDb(props.value, hz, rate) : filterDb(props.value, hz, rate)
    return `${((i / POINTS) * WIDTH).toFixed(1)} ${y(db).toFixed(1)}`
  }).join("L")
  return (
    <div role="img" data-curve={name} aria-label={t("fx_curve", { name: t(`fx_${name}`) })} className="relative h-16 w-full overflow-hidden rounded-[4px] bg-[rgb(var(--hh-s-tief,13_20_32))]">
      <svg aria-hidden viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
        <path d={`M0 ${y(0)}H${WIDTH}${MARKS.map(([hz]) => `M${(hzPlace(hz) * WIDTH).toFixed(1)} 0V${HEIGHT}`).join("")}`} stroke="#9aa7bc" strokeOpacity={0.3} vectorEffect="non-scaling-stroke" />
        <path d={`M0 ${y(0)}L${line}L${WIDTH} ${y(0)}Z`} fill={value.on ? "#69d7ff" : "#9aa7bc"} fillOpacity={0.15} />
        <path data-line d={`M${line}`} fill="none" stroke={value.on ? "#69d7ff" : "#9aa7bc"} strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </svg>
      {MARKS.map(([hz, text]) => <span key={hz} aria-hidden className="absolute bottom-0 pl-0.5 text-[9px] leading-3 text-[#9aa7bc]" style={{ left: `${hzPlace(hz) * 100}%` }}>{text}</span>)}
    </div>
  )
}
