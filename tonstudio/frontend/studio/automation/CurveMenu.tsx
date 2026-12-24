import { useTranslation } from "react-i18next"
import { Menu, MenuItem, MenuLine, type Place } from "../Menu"
import { chosenAt, curveAt, deleteChosen, holdPoints, putOnCurve, type CurveSpot } from "./automationActions"
import { choosePoints } from "./automationStore"

/** Menü der Zeichenfläche: dieselben Befehle wie die Tasten. `tick`: Stelle des Abspielstrichs */
export function CurveMenu({ place, spot, knob, tick, onClose }: { place: Place; spot: CurveSpot; knob: number; tick: () => number; onClose: () => void }) {
  const { t } = useTranslation("tonstudio")
  const chosen = chosenAt(spot)
  const none = chosen.length === 0
  const holds = !none && chosen.every((p) => p.hold)
  return (
    <Menu place={place} label={t("automation_menu")} onClose={onClose}>
      <MenuItem shortcut="H" disabled={none} onPick={() => holdPoints(spot, chosen.map((p) => p.tick))}>{holds ? t("automation_hold_off") : t("automation_hold_on")}</MenuItem>
      <MenuItem shortcut={t("strip_key_delete")} danger disabled={none} onPick={() => deleteChosen(spot)}>{t("automation_delete")}</MenuItem>
      <MenuLine />
      <MenuItem shortcut={t("strip_key_edit")} onPick={() => putOnCurve(spot, tick(), knob)}>{t("automation_here")}</MenuItem>
      <MenuItem shortcut={t("automation_key_all")} disabled={!curveAt(spot)} onPick={() => choosePoints(curveAt(spot)?.points.map((p) => p.tick) ?? [])}>{t("automation_all")}</MenuItem>
    </Menu>
  )
}
