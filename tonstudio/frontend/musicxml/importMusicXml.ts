// Einstieg für die Oberfläche: MusicXML-Datei lesen und einen Song-Entwurf samt Bericht liefern. Es wird nichts hochgeladen und nichts
// angelegt, das macht der Aufrufer. Scheitert etwas, gibt es einen `MusicXmlError` und keinen halben Song.
import type { SongDraft } from "../types"
import { readScore } from "./readFile"
import type { MusicXmlReport } from "./report"
import { musicXmlToSong } from "./toSong"

/** `data`: Inhalt von .musicxml, .xml oder .mxl. Der Name dient nur zur Anzeige und als Titel, wenn in der Datei keiner steht. */
export async function readMusicXml(data: ArrayBuffer, fileName: string): Promise<{ song: SongDraft; report: MusicXmlReport }> {
  return musicXmlToSong(await readScore(data), fileName)
}
