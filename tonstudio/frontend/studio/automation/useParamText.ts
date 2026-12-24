// Namen und Werte der Regler, wie sie im Mischpult und im Effektfeld heißen.
import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import type { AutomationParam } from "../../edit/automationModel"
import { fieldText } from "../mixer/fxFields"
import { partsOf } from "./paramModel"

export interface ParamText {
  /** „Lautstärke“, „In Hall“, „EQ, Tiefen: Pegel“ */
  name(param: AutomationParam): string
  /** Mit Einheit: „-6 dB“, „3,5 kHz“, „20 % links“ */
  value(param: AutomationParam, value: number): string
}

export function useParamText(): ParamText {
  const { t, i18n } = useTranslation("tonstudio")
  const { language } = i18n
  return useMemo(() => ({
    name(param) {
      const parts = partsOf(param)
      if (parts.area === "strip") return parts.field === "pan" ? t("step_pan") : t("step_gain")
      if (parts.area === "sends") {
        const { send } = parts
        return t("fx_send", { name: t(`fx_${send}`) })
      }
      const { effect: name, band, field } = parts
      const label = name === "compressor" && field === "gain_db" ? t("fx_field_makeup") : t(`fx_field_${field}`)
      return `${t(`fx_${name}`)}${band ? `, ${t(`fx_band_${band}`)}` : ""}: ${label}`
    },
    value(param, value) {
      if (param === "pan") {
        const side = Math.round(Math.abs(value) * 100)
        return side === 0 ? t("pan_center") : value < 0 ? t("pan_left", { value: side }) : t("pan_right", { value: side })
      }
      const parts = partsOf(param)
      return fieldText(parts.area === "sends" ? "share" : parts.field as "gain_db", value, language, param === "gain_db" ? t("gain_off") : undefined)
    },
  }), [t, language])
}
