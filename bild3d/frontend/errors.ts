import i18n from "@/i18n"

// Fehlercodes aus backend/routes.py und backend/errors.py. Der Kern übersetzt coded-Fehler über den Namespace „errors“.
const de = {
  bild3d_job_not_found: "Diesen Auftrag gibt es nicht.",
  bild3d_cannot_cancel: "Dieser Auftrag ist schon beendet und lässt sich nicht mehr abbrechen.",
  bild3d_bad_path: "Das Modell liegt an einem nicht erlaubten Ort und wird nicht ausgeliefert.",
  bild3d_bad_input: "Eine Eingabe ist ungültig.",
  bild3d_bad_image: "Das Bild ist nicht brauchbar. Erlaubt sind PNG, JPEG und WebP bis 20 MB und 8192 Pixel je Seite.",
  bild3d_no_backend: "Es ist kein 3D-Backend eingerichtet (lokale Medien-Runtime auf dem GPU-Rechner). Ein Admin muss es einrichten.",
  bild3d_queue_full: "Es warten schon zu viele Aufträge von dir. Warte, bis einer fertig ist, oder brich einen ab.",
  bild3d_blender_missing: "Blender ist nicht eingerichtet. Ein Admin muss unter Erweiterungen „3D / Blender“ einrichten.",
  bild3d_printer_code_missing: "Für diesen Drucker ist noch kein Zugangscode gespeichert.",
  bild3d_printer_unreachable: "Der Drucker ist nicht erreichbar oder antwortet nicht rechtzeitig.",
  bild3d_printer_auth_failed: "Der Drucker hat den Zugangscode abgelehnt.",
  bild3d_printer_cert_mismatch: "Das Zertifikat des Druckers hat sich geändert – Verbindung abgebrochen. Bitte prüfen.",
  bild3d_printer_camera_failed: "Das Kamerabild des Druckers ließ sich nicht holen.",
  bild3d_printer_ffmpeg_missing: "ffmpeg fehlt auf dem Server. Ein Admin muss es installieren.",
  bild3d_printer_precheck_failed: "Vor-Druck-Prüfung rot (Düse, Farbe, Hotend-Typ, Modell-ID oder Prüfsumme passen nicht, oder der Drucker ist beschäftigt). Nichts gestartet.",
  bild3d_printer_confirm_required: "Ein Druckstart braucht deine ausdrückliche Bestätigung.",
  bild3d_printer_stop_confirm_required: "Abbrechen braucht deine Bestätigung – der Druck ist danach verloren.",
}
const en = {
  bild3d_job_not_found: "This job does not exist.",
  bild3d_cannot_cancel: "This job has already ended and cannot be cancelled.",
  bild3d_bad_path: "The model is stored in a path that is not allowed and will not be served.",
  bild3d_bad_input: "An input is invalid.",
  bild3d_bad_image: "The image is not usable. Allowed are PNG, JPEG and WebP up to 20 MB and 8192 pixels per side.",
  bild3d_no_backend: "No 3D backend is set up (local media runtime on the GPU machine). An admin has to set it up.",
  bild3d_queue_full: "Too many of your jobs are waiting. Wait until one is done or cancel one.",
  bild3d_blender_missing: "Blender is not set up. An admin has to set up “3D / Blender” under extensions.",
  bild3d_printer_code_missing: "No access code is stored for this printer yet.",
  bild3d_printer_unreachable: "The printer is not reachable or does not answer in time.",
  bild3d_printer_auth_failed: "The printer rejected the access code.",
  bild3d_printer_cert_mismatch: "The printer certificate changed – connection aborted. Please check.",
  bild3d_printer_camera_failed: "Could not fetch the printer camera image.",
  bild3d_printer_ffmpeg_missing: "ffmpeg is missing on the server. An admin has to install it.",
  bild3d_printer_precheck_failed: "Pre-print check failed (nozzle, colour, hotend type, model id or checksum do not match, or the printer is busy). Nothing was started.",
  bild3d_printer_confirm_required: "Starting a print needs your explicit confirmation.",
  bild3d_printer_stop_confirm_required: "Stopping needs your confirmation – the print is lost afterwards.",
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
