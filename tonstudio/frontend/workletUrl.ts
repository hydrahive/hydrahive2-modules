// Adresse des Klang-Worklets. Diese Datei liegt absichtlich hier oben: gen-modules.mjs im Kern prüft Importe mit
// „../“ auf vorhandene Dateien, kennt das Anhängsel „?url“ nicht und würde das ganze Modul still entfernen.
// `no-inline`: Kleine Dateien würden sonst als `data:` eingebettet, und das verbieten die Kopfzeilen des Servers.
import capture from "./engine/capture.worklet.js?url&no-inline"
import dynamics from "./engine/dynamics.worklet.js?url&no-inline"
import stretchWorker from "./engine/stretch.worker.js?url&no-inline"
import stretchLib from "./vendor/signalsmith/SignalsmithStretch.js?url"
import osmd from "./vendor/osmd/opensheetmusicdisplay.min.js?url"
import url from "./vendor/spessasynth/lib/spessasynth_processor.min.js?url"

export const workletUrl: string = url
/** Eigene Worklets: Seitenkette, Limiter, Lautheit */
export const dynamicsUrl: string = dynamics
/** Aufnahme vom Mikrofon, lädt erst mit ihm */
export const captureUrl: string = capture
/** Tempo ohne Tonhöhe: eigener Worker und die Bibliothek, die er lädt */
export const stretchWorkerUrl: string = stretchWorker
export const stretchLibUrl: string = stretchLib
/** Notenblatt: lädt erst mit dem Reiter „Noten“ (studio/score/osmd.ts) */
export const osmdUrl: string = osmd
