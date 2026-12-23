// Farbstufen des Kerns für das Canvas. Fehlt eine Stufe (älterer Kern), gilt der Rückfallwert.
const STEPS = {
  deep: ["tief", "13 20 32"], head: ["kopf", "31 42 61"], edge: ["rand", "42 54 75"], strong: ["rand-hover", "70 97 127"],
} as const

export type Palette = Record<keyof typeof STEPS, string>

export function readPalette(element: Element): Palette {
  const style = getComputedStyle(element)
  return Object.fromEntries(Object.entries(STEPS).map(([name, [step, fallback]]) =>
    [name, `rgb(${style.getPropertyValue(`--hh-s-${step}`).trim() || fallback})`])) as Palette
}
