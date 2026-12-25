// Datei → XML-Baum. Ob es ein Archiv (.mxl) oder reines XML ist, entscheidet der Inhalt, nicht die Endung.
import { MusicXmlError } from "./errors"
import { child, childrenOf, decodeXml, MAX_XML_MB, readXml, type XmlNode } from "./xmlRead"
import { isSafePath, readZip, unzip, type UnzipBudget } from "./zip"

const MB = 1024 * 1024
const CONTAINER = "META-INF/container.xml"
const MAX_CONTAINER = 64 * 1024
/** Alles, was ein Archiv entpackt enthalten darf, auch Bilder, die wir nie auspacken */
const MAX_TOTAL_MB = 128
const SCORE_TYPE = "application/vnd.recordare.musicxml+xml"

async function fromArchive(bytes: Uint8Array): Promise<Uint8Array> {
  const entries = readZip(bytes), budget: UnzipBudget = { left: MAX_XML_MB * MB + MAX_CONTAINER, limitMb: MAX_XML_MB }
  let claimed = 0
  for (const { size } of entries.values()) claimed += size
  if (claimed > MAX_TOTAL_MB * MB) throw new MusicXmlError("too_big", { limit: MAX_TOTAL_MB })
  const container = entries.get(CONTAINER)
  if (!container) throw new MusicXmlError("archive")
  const root = readXml(decodeXml(await unzip(container, MAX_CONTAINER, budget)))
  if (root.name !== "container") throw new MusicXmlError("archive")
  // Weitere Einträge sind andere Fassungen derselben Noten, etwa ein PDF. Ohne bekannte Angabe gilt der erste, was er ist, zeigt der Inhalt.
  const files = childrenOf(child(root, "rootfiles"), "rootfile"), type = (f: XmlNode) => f.attributes.get("media-type")
  const path = (files.find((f) => type(f) === SCORE_TYPE) ?? files.find((f) => type(f) === undefined) ?? files[0])?.attributes.get("full-path")
  if (path === undefined) throw new MusicXmlError("archive")
  if (!isSafePath(path)) throw new MusicXmlError("archive_path")
  const score = entries.get(path)
  if (!score) throw new MusicXmlError("archive")
  return unzip(score, MAX_XML_MB * MB, budget)
}

/** Wurzel der Partitur, sicher `score-partwise` */
export async function readScore(data: ArrayBuffer): Promise<XmlNode> {
  if (data.byteLength > MAX_XML_MB * MB) throw new MusicXmlError("too_big", { limit: MAX_XML_MB })
  const bytes = new Uint8Array(data), isZip = bytes[0] === 0x50 && bytes[1] === 0x4b
  const root = readXml(decodeXml(isZip ? await fromArchive(bytes) : bytes))
  if (root.name === "score-timewise") throw new MusicXmlError("timewise")
  if (root.name !== "score-partwise") throw new MusicXmlError("not_musicxml")
  return root
}
