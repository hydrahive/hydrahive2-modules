import { Pencil } from "lucide-react"
import { useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { useSelection } from "../selection"
import { ZOOM_STEP, type TimelineController } from "./controller"
import { SNAP_MODES, type SnapMode } from "./grid"

const small = "px-2 py-0.5"

/** Auswahl, Raster, Zoom, „Alles zeigen“ und Mitlaufen */
export function TimelineTools({ controller }: { controller: TimelineController }) {
  const { t } = useTranslation("tonstudio")
  const follow = useSyncExternalStore(controller.subscribe, controller.getFollow)
  const snap = useSyncExternalStore(controller.subscribe, controller.getSnap)
  const pen = useSyncExternalStore(controller.subscribe, controller.getPen)
  const count = useSelection((s) => s.ids.size)
  const hint = follow === "paused" ? t("follow_paused") : t("follow_hint")
  return (
    <>
      <span role="status" className="mr-2 text-xs text-[#c8f2ff]">{count > 0 && t("blocks_selected", { count })}</span>
      <CockpitButton
        className={`${small} mr-2 flex items-center gap-1`} tone={pen ? "primary" : "default"} aria-pressed={pen} title={t("paint_hint")}
        onClick={() => controller.setPen(!pen)}
      >
        <Pencil size={12} aria-hidden />{t("paint")}
      </CockpitButton>
      <label title={t("snap_hint")} className="mr-2 flex items-center gap-1 text-xs text-[#9aa7bc]">{t("snap")}
        <select
          value={snap} onChange={(e) => controller.setSnap(e.target.value as SnapMode)}
          className="rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-1.5 py-0.5 text-xs text-[#e8eef8]"
        >
          {SNAP_MODES.map((mode) => <option key={mode} value={mode}>{t(`snap_${mode}`)}</option>)}
        </select>
      </label>
      <CockpitButton className={small} aria-label={t("zoom_out")} title={`${t("zoom_out")} (−)`} onClick={() => controller.zoom(1 / ZOOM_STEP)}>−</CockpitButton>
      <CockpitButton className={small} aria-label={t("zoom_in")} title={`${t("zoom_in")} (+). ${t("zoom_hint")}`} onClick={() => controller.zoom(ZOOM_STEP)}>+</CockpitButton>
      <CockpitButton className={small} title={`${t("zoom_fit")} (0)`} onClick={() => controller.fit()}>{t("zoom_fit")}</CockpitButton>
      <CockpitButton className={small} tone={follow === "on" ? "primary" : "default"} aria-pressed={follow === "on"} title={hint} onClick={() => controller.toggleFollow()}>{t("follow")}</CockpitButton>
    </>
  )
}
