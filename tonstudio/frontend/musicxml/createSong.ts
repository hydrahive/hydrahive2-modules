// MusicXML-Datei in ein Projekt importieren. Gelesen wird nur im Browser, die Datei selbst kommt nicht auf den Server.
import { tonstudioApi } from "../api"
import type { Song } from "../types"
import { MusicXmlError } from "./errors"
import { readMusicXml } from "./importMusicXml"
import type { MusicXmlReport } from "./report"
import { MAX_XML_MB } from "./xmlRead"

export async function importMusicXml(projectId: string, file: File, onStep: (step: "read" | "create") => void): Promise<{ song: Song; report: MusicXmlReport }> {
  onStep("read")
  if (file.size > MAX_XML_MB * 1024 * 1024) throw new MusicXmlError("too_big", { limit: MAX_XML_MB })
  const { song, report } = await readMusicXml(await file.arrayBuffer(), file.name)
  onStep("create")
  return { song: await tonstudioApi.importSong(projectId, song), report }
}
