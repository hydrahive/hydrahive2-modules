import { useSyncExternalStore } from "react"

/** Darunter bleibt das Anhören bedienbar, Zeitachse und Editoren zeigen einen Hinweis. Gleich `min-[900px]:` in den Klassen.
 * Beim Drucken zählt sonst die Breite des Papiers: Der Reiter „Noten“ verschwände samt seiner Druckansicht. */
const QUERY = "(min-width: 900px), print"

function subscribe(changed: () => void): () => void {
  const list = window.matchMedia(QUERY)
  list.addEventListener("change", changed)
  return () => list.removeEventListener("change", changed)
}

export const isWide = (): boolean => window.matchMedia(QUERY).matches
/** Reicht die Fensterbreite für Zeitachse und Editoren? */
export const useWide = (): boolean => useSyncExternalStore(subscribe, isWide)
