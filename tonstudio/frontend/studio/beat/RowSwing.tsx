import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { Frame } from "../piano/ToolWindow"
import { grab } from "../history"
import { Slider } from "../Slider"
import { setRowSwing } from "./beatActions"

/** Zeile, deren Swing gerade offen ist, und der Knopf dazu */
export interface SwingSpot {
  patternId: string
  pitch: number
  anchor: { current: HTMLElement | null }
}

interface Props {
  spot: SwingSpot
  name: string
  /** Eigener Swing der Zeile, sonst gilt `grid` */
  own: number | undefined
  grid: number
  onClose: () => void
}

/** Doppelklick und Entf am Regler: wieder wie das Raster. Als Wert kommt −1 sonst nicht vor. */
const AS_GRID = -1
/** Der Knopf ist immer ein eigener Schritt, auch gleich nach dem Regler. */
const ALWAYS = -1

/** Kleines Fenster für den Swing einer Zeile */
export function RowSwing({ spot: { patternId, pitch, anchor }, name, own, grid, onClose }: Props) {
  const { t } = useTranslation("tonstudio")
  const percent = Math.round((own ?? grid) * 100)
  const set = (value: number) => setRowSwing(patternId, pitch, value === AS_GRID ? null : value / 100)
  const label = t("beat_row_swing", { name })
  return (
    <Frame label={label} title={<p className="min-w-0 truncate font-black text-[#e8eef8]">{label}</p>} width={270} anchor={anchor} onClose={() => { onClose(); anchor.current?.focus() }}>
      <Slider
        label={label} value={percent} min={0} max={100} step={1} reset={AS_GRID} spoken={`${percent} %`} shown={`${percent} %`}
        hint={t("beat_row_swing_hint")} className="min-w-0 flex-1" onChange={set}
      />
      <CockpitButton className="mt-2 px-2 py-1" tone={own === undefined ? "primary" : "default"} aria-pressed={own === undefined} onClick={() => { grab(ALWAYS); set(AS_GRID) }}>
        {t("beat_row_swing_reset", { percent: Math.round(grid * 100) })}
      </CockpitButton>
    </Frame>
  )
}
