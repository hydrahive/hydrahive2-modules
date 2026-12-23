import type { MouseEvent } from "react"

/**
 * Kam das Kontextmenü von der Menü-Taste oder Umschalt+F10? Dann gibt es keine Zeigerstelle, und es gilt die Auswahl.
 * Chromium meldet sie mit Knopf −1 und der Zeigerart „mouse“, andere Browser ohne Zeigerart. Langes Drücken ist „touch“.
 */
export function byMenuKey(e: MouseEvent): boolean {
  const { pointerType } = e.nativeEvent as PointerEvent
  return pointerType !== "touch" && (e.button < 0 || (e.button !== 2 && !pointerType))
}
