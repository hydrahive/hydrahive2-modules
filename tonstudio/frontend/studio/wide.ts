import { useSyncExternalStore } from "react"

/** Darunter bleibt das Anhören bedienbar, Zeitachse und Editoren zeigen einen Hinweis. Gleich `min-[900px]:` in den Klassen. */
const QUERY = "(min-width: 900px)"
let onScreen: boolean | null = null

function subscribe(changed: () => void): () => void {
  const list = window.matchMedia(QUERY)
  list.addEventListener("change", changed)
  return () => list.removeEventListener("change", changed)
}

/** Beim Drucken meldet der Browser die Breite des Papiers. Dann gilt weiter die des Fensters, sonst baute sich das Studio dafür um. */
export function isWide(): boolean {
  if (onScreen !== null && window.matchMedia("print").matches) return onScreen
  return onScreen = window.matchMedia(QUERY).matches
}
/** Reicht die Fensterbreite für Zeitachse und Editoren? */
export const useWide = (): boolean => useSyncExternalStore(subscribe, isWide)
