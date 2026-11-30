import i18n from "@/i18n"

// Fehlercodes aus backend/routes.py und backend/errors.py. Der Kern übersetzt coded-Fehler über den Namespace „errors“.
const de = {
  bild3d_job_not_found: "Diesen Auftrag gibt es nicht.",
  bild3d_cannot_cancel: "Dieser Auftrag ist schon beendet und lässt sich nicht mehr abbrechen.",
  bild3d_bad_path: "Das Modell liegt an einem nicht erlaubten Ort und wird nicht ausgeliefert.",
}
const en = {
  bild3d_job_not_found: "This job does not exist.",
  bild3d_cannot_cancel: "This job has already ended and cannot be cancelled.",
  bild3d_bad_path: "The model is stored in a path that is not allowed and will not be served.",
}

let done = false
export function registerBild3dErrors(): void {
  if (done) return
  done = true
  i18n.addResourceBundle("de", "errors", de, true, false)
  i18n.addResourceBundle("en", "errors", en, true, false)
}

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
