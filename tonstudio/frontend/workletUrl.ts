// Adresse des Klang-Worklets. Diese Datei liegt absichtlich hier oben: gen-modules.mjs im Kern prüft Importe mit
// „../“ auf vorhandene Dateien, kennt das Anhängsel „?url“ nicht und würde das ganze Modul still entfernen.
import url from "./vendor/spessasynth/lib/spessasynth_processor.min.js?url"

export const workletUrl: string = url
