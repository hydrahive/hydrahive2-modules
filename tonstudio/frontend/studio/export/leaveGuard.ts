// Der Browser rechnet selbst: Wer die Seite verlässt, solange ein Export läuft, verliert ihn. Davor fragt er nach.
import { isRunning } from "./exportModel"
import { useExport } from "./exportStore"

const ask = (e: BeforeUnloadEvent) => e.preventDefault()

/** Gilt, solange die Seite offen ist, auch in der Bibliothek und auf anderen Seiten. */
export const guardExport = (): (() => void) => useExport.subscribe(({ step }, before) => {
  if (isRunning(step) === isRunning(before.step)) return
  if (isRunning(step)) window.addEventListener("beforeunload", ask)
  else window.removeEventListener("beforeunload", ask)
})
