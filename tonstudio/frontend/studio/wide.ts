import { useSyncExternalStore } from "react"

/** Darunter bleibt das Anhören bedienbar, Zeitachse und Editoren zeigen einen Hinweis. Gleich `min-[900px]:` in den Klassen. */
const QUERY = "(min-width: 900px)"

function subscribe(changed: () => void): () => void {
  const list = window.matchMedia(QUERY)
  list.addEventListener("change", changed)
  return () => list.removeEventListener("change", changed)
}

/** Reicht die Fensterbreite für Zeitachse und Editoren? */
export const useWide = (): boolean => useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches)
