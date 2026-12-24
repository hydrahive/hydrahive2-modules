// Regler einer Kurve: welche es gibt, ihr Weg von 0 bis 1, Schritte, Beschriftung der Höhe und Zahleneingabe. Der Weg ist
// derselbe, auf dem `valueAt` zwischen zwei Punkten gerade läuft: So sind Kurven auf der Zeichenfläche gerade Linien.
// Reine Funktionen.
import { isLogarithmic } from "../../edit/automationLine"
import { AUTOMATION, type AutomationParam } from "../../edit/automationModel"
import { EFFECTS, type BandName, type EffectName, type SendName } from "../../edit/effectModel"
import type { FieldName } from "../mixer/fxFields"

export const PARAMS = Object.keys(AUTOMATION) as AutomationParam[]

export type ParamParts =
  | { area: "strip"; field: "gain_db" | "pan" }
  | { area: "sends"; send: SendName }
  | { area: "effects"; effect: EffectName; band?: BandName; field: FieldName }

export function partsOf(param: AutomationParam): ParamParts {
  const [area, name, ...path] = param.split(".")
  if (area === "sends") return { area, send: name as SendName }
  if (area !== "effects") return { area: "strip", field: area as "gain_db" | "pan" }
  const field = path[path.length - 1] as FieldName
  return { area, effect: name as EffectName, field, ...(path.length > 1 && { band: path[0] as BandName }) }
}

/** Regler ohne Kurve für die Auswahl: Kanalzug, Anteile, dann jeder Effekt für sich */
export function groupsOf(without: ReadonlySet<string>): { of: "strip" | "sends" | EffectName; params: AutomationParam[] }[] {
  const rest = PARAMS.filter((p) => !without.has(p))
  const has = (of: string) => rest.filter((p) => {
    const parts = partsOf(p)
    return (parts.area === "effects" ? parts.effect : parts.area) === of
  })
  return (["strip", "sends", ...EFFECTS] as const).map((of) => ({ of, params: has(of) })).filter((g) => g.params.length > 0)
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const spanOf = (param: AutomationParam) => AUTOMATION[param][1] - AUTOMATION[param][0]
/** Feinster Wert eines geraden Reglers */
const gridOf = (param: AutomationParam) => (spanOf(param) > 10 ? 0.1 : 0.01)

/** Auf den Regler gerundet: logarithmisch drei Ziffern, gerade eine oder zwei Stellen */
export function tidy(param: AutomationParam, value: number): number {
  const [min, max] = AUTOMATION[param]
  const inside = clamp(value, min, max)
  if (isLogarithmic(param)) return clamp(Number(Number(inside.toPrecision(3)).toFixed(3)), min, max)
  const grid = gridOf(param)
  return clamp(Number((Math.round(inside / grid) * grid).toFixed(2)), min, max) || 0
}

/** Wert → Stelle auf dem Reglerweg, 0 bis 1 */
export function shareOf(param: AutomationParam, value: number): number {
  const [min, max] = AUTOMATION[param]
  const inside = clamp(value, min, max)
  return isLogarithmic(param) ? Math.log(inside / min) / Math.log(max / min) : (inside - min) / (max - min)
}
/** Stelle → gerundeter Wert */
export function valueOf(param: AutomationParam, share: number): number {
  const [min, max] = AUTOMATION[param]
  const at = clamp(share, 0, 1)
  return tidy(param, isLogarithmic(param) ? min * (max / min) ** at : min + (max - min) * at)
}

/** Wert nach `steps` Pfeiltasten: dB in halben Schritten, sonst rund ein Hundertstel des Wegs. `fine`: ein Fünftel davon */
export function stepValue(param: AutomationParam, value: number, steps: number, fine = false): number {
  const part = fine ? 0.2 : 1
  if (isLogarithmic(param)) return valueOf(param, shareOf(param, value) + (steps * part) / 100)
  const step = param.endsWith("_db") ? 0.5 : spanOf(param) / 100
  return tidy(param, value + steps * Math.max(gridOf(param), step * part))
}

/** Werte für die Beschriftung der Höhe, von unten nach oben. Näher als `gap` (Anteil am Weg) stehen keine zwei. */
export function marksOf(param: AutomationParam, gap: number): number[] {
  const [min, max] = AUTOMATION[param]
  const between: number[] = []
  if (isLogarithmic(param)) {
    for (let ten = 10 ** Math.floor(Math.log10(min)); ten < max; ten *= 10) between.push(ten, 2 * ten, 5 * ten)
  } else {
    const step = param.endsWith("_db") ? (spanOf(param) > 40 ? 12 : 6) : spanOf(param) / 4
    for (let v = Math.ceil(min / step) * step; v < max; v += step) between.push(v)
  }
  const kept = [min, max]
  const fits = (v: number) => v > min && v < max && kept.every((k) => Math.abs(shareOf(param, k) - shareOf(param, v)) >= gap)
  // Die Null zählt mehr als ihre Nachbarn, danach die Zehnerpotenzen.
  const weight = (v: number) => (Math.abs(v) < 1e-9 ? 0 : isLogarithmic(param) && Number.isInteger(Math.round(Math.log10(v) * 1e6) / 1e6) ? 1 : 2)
  for (const v of between.map((x) => Number(x.toFixed(3)) || 0).sort((a, b) => weight(a) - weight(b))) if (fits(v)) kept.push(v)
  return kept.sort((a, b) => a - b)
}

/** Anteile und Panorama stehen im Eingabefeld in Prozent. */
const isPercent = (param: AutomationParam) => param === "pan" || param.startsWith("sends.") || param.endsWith(".mix")
export function unitOf(param: AutomationParam): string {
  if (isPercent(param)) return "%"
  if (param.endsWith("_db")) return "dB"
  if (param.endsWith("_ms")) return "ms"
  return param.endsWith("freq") || param.endsWith("_hz") ? "Hz" : ""
}
export const numberText = (param: AutomationParam, value: number, language: string): string =>
  (isPercent(param) ? value * 100 : value).toLocaleString(language, { useGrouping: false, maximumFractionDigits: isPercent(param) ? 1 : 3 })

/** „-6“, „−2,5 dB“, „3,5 kHz“, „35 %“. `null`: keine Zahl oder außerhalb des Reglers */
export function parseNumber(param: AutomationParam, text: string): number | null {
  const found = /^([+\-−]?)(\d{1,6}(?:[.,]\d{1,4})?|[.,]\d{1,4})\s*(k?)\s*(hz|ms|db|%|: ?1)?$/i.exec(text.trim())
  if (!found || (found[3] && unitOf(param) !== "Hz")) return null
  const size = Number(found[2].replace(",", ".")) * (found[3] ? 1000 : 1) * (isPercent(param) ? 0.01 : 1)
  const value = Math.round((/[-−]/.test(found[1]) ? -size : size) * 1000) / 1000 || 0
  const [min, max] = AUTOMATION[param]
  return value >= min && value <= max ? value : null
}
