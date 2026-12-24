// Adresse des Klang-Worklets. Diese Datei liegt absichtlich hier oben: gen-modules.mjs im Kern prüft Importe mit
// „../“ auf vorhandene Dateien, kennt das Anhängsel „?url“ nicht und würde das ganze Modul still entfernen.
// `no-inline`: Kleine Dateien würden sonst als `data:` eingebettet, und das verbieten die Kopfzeilen des Servers.
import dynamics from "./engine/dynamics.worklet.js?url&no-inline"
import url from "./vendor/spessasynth/lib/spessasynth_processor.min.js?url"

export const workletUrl: string = url
/** Eigene Worklets: Seitenkette, Limiter, Lautheit */
export const dynamicsUrl: string = dynamics
