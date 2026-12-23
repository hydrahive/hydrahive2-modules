import i18n from "@/i18n"

// Fehlercodes aus backend/routes*.py und _http.py. Der Kern übersetzt coded-Fehler über den Namespace "errors"; die
// Modul-Bundles werden dort flach (Object.assign) gemischt, deshalb hier ein Deep-Merge, damit die Kern-Texte
// erhalten bleiben.
const de = {
  song_not_found: "Song nicht gefunden",
  version_not_found: "Diese Version gibt es nicht (mehr)",
  version_conflict: "Der Song wurde inzwischen woanders geändert (Stand {{current}}). Bitte neu laden.",
  invalid_song: "Ungültige Song-Daten: {{message}}",
  song_format_unknown: "Song-Format unbekannt: {{message}}",
  source_outside_project: "Ein Clip oder Sample liegt außerhalb des Projekts",
  source_not_audio: "Ein Sample ist keine Audiodatei",
  upload_rejected: "Upload abgelehnt: {{message}}",
  clip_not_found: "Clip nicht gefunden",
  file_not_found: "Datei nicht gefunden",
  score_not_found: "MIDI-Datei nicht gefunden",
  score_rejected: "MIDI-Datei abgelehnt: {{message}}",
  soundfont_not_found: "Klangbank nicht gefunden",
  soundfont_rejected: "Klangbank abgelehnt: {{message}}",
  soundfont_missing: "Die Klangbank dieser Spuren gibt es im Projekt nicht (mehr): {{tracks}}. Bitte die Klangbank neu hochladen und zuweisen oder ein anderes Instrument wählen.",
  soundfont_in_use: "Die Klangbank wird noch benutzt von: {{titles}}. Bitte dort zuerst ein anderes Instrument wählen.",
  invalid_request: "Ungültiger Auftrag: {{message}}",
  unknown_model: "Unbekanntes Modell: {{model}}",
  generation_failed: "Erzeugen fehlgeschlagen: {{message}}",
  label_rejected: "Umbenennen nicht möglich: {{message}}",
  produce_busy: "Es laufen schon vier Aufträge. Bitte warten, bis einer fertig ist.",
}
const en = {
  song_not_found: "Song not found",
  version_not_found: "This version does not exist (any more)",
  version_conflict: "The song was changed elsewhere (version {{current}}). Please reload.",
  invalid_song: "Invalid song data: {{message}}",
  song_format_unknown: "Unknown song format: {{message}}",
  source_outside_project: "A clip or sample lies outside the project",
  source_not_audio: "A sample is not an audio file",
  upload_rejected: "Upload rejected: {{message}}",
  clip_not_found: "Clip not found",
  file_not_found: "File not found",
  score_not_found: "MIDI file not found",
  score_rejected: "MIDI file rejected: {{message}}",
  soundfont_not_found: "Sound bank not found",
  soundfont_rejected: "Sound bank rejected: {{message}}",
  soundfont_missing: "The sound bank of these tracks does not exist in the project (any more): {{tracks}}. Please upload and assign it again or choose another instrument.",
  soundfont_in_use: "The sound bank is still used by: {{titles}}. Please choose another instrument there first.",
  invalid_request: "Invalid request: {{message}}",
  unknown_model: "Unknown model: {{model}}",
  generation_failed: "Generation failed: {{message}}",
  label_rejected: "Rename not possible: {{message}}",
  produce_busy: "Four orders are already running. Please wait until one is finished.",
}

let done = false
export function registerTonstudioErrors(): void {
  if (done) return
  done = true
  i18n.addResourceBundle("de", "errors", de, true, false)
  i18n.addResourceBundle("en", "errors", en, true, false)
}

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
