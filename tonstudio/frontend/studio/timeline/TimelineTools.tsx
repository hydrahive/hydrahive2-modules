import { useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { ZOOM_STEP, type TimelineController } from "./controller"

const small = "px-2 py-0.5"

/** Zoom, „Alles zeigen“ und Mitlaufen */
export function TimelineTools({ controller }: { controller: TimelineController }) {
  const { t } = useTranslation("tonstudio")
  const follow = useSyncExternalStore(controller.subscribe, controller.getFollow)
  const hint = follow === "paused" ? t("follow_paused") : t("follow_hint")
  return (
    <>
      <CockpitButton className={small} aria-label={t("zoom_out")} title={`${t("zoom_out")} (−)`} onClick={() => controller.zoom(1 / ZOOM_STEP)}>−</CockpitButton>
      <CockpitButton className={small} aria-label={t("zoom_in")} title={`${t("zoom_in")} (+). ${t("zoom_hint")}`} onClick={() => controller.zoom(ZOOM_STEP)}>+</CockpitButton>
      <CockpitButton className={small} title={`${t("zoom_fit")} (0)`} onClick={() => controller.fit()}>{t("zoom_fit")}</CockpitButton>
      <CockpitButton className={small} tone={follow === "on" ? "primary" : "default"} aria-pressed={follow === "on"} title={hint} onClick={() => controller.toggleFollow()}>{t("follow")}</CockpitButton>
    </>
  )
}
