// Kleiner XML-Leser für fremde MusicXML-Dateien. Er lädt nie etwas nach und kennt keine eigenen Entitäten: Verweise nach außen lehnt er
// ab, Verarbeitungsanweisungen überspringt er. Jedes Zeichen wird nur einmal angesehen, Verschachtelung liegt auf einem Stapel. Reine Funktionen.
import { MusicXmlError } from "./errors"

export interface XmlNode {
  name: string
  attributes: ReadonlyMap<string, string>
  children: XmlNode[]
  /** Eigener Text ohne den der Kinder, ohne Leerraum am Rand */
  text: string
}

/** Entpackt. 100.000 Noten brauchen je nach Programm 25 bis 45 MB. */
export const MAX_XML_MB = 48
const MAX_DEPTH = 64
const MAX_ELEMENTS = 1_500_000
const MAX_ATTRIBUTES = 3_000_000
const MAX_OWN_ATTRIBUTES = 64
const MAX_TEXT = 100_000

const NO_ATTRIBUTES: ReadonlyMap<string, string> = new Map()
const NAME = /[A-Za-z_:\u00c0-\ufffd][-\w:.\u00b7-\ufffd]{0,99}/y
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }

const damaged = () => new MusicXmlError("damaged")
const external = () => new MusicXmlError("external")

/** Bytes → Text. UTF-8, mit Kennung am Anfang auch UTF-16. */
export function decodeXml(data: Uint8Array): string {
  if (data.length === 0) throw new MusicXmlError("empty")
  if (data.length > MAX_XML_MB * 1024 * 1024) throw new MusicXmlError("too_big", { limit: MAX_XML_MB })
  const [a, b, c, d] = data, little = a === 0xff && b === 0xfe, big = a === 0xfe && b === 0xff
  // UTF-32 und UTF-16 ohne Kennung
  if ((little && c === 0 && d === 0) || (!little && !big && (a === 0 || b === 0))) throw new MusicXmlError("encoding")
  try {
    return new TextDecoder(little ? "utf-16le" : big ? "utf-16be" : "utf-8", { fatal: true }).decode(data)
  } catch {
    const declared = /^\s*<\?xml[^>]*?encoding\s*=\s*["']([\w.-]+)/.exec(new TextDecoder("windows-1252").decode(data.subarray(0, 200)))?.[1]
    throw new MusicXmlError(declared && !/^utf-?8$/i.test(declared) ? "encoding" : "damaged")
  }
}

/** Zeichenverweise und die fünf eingebauten Namen. Alles andere müsste jemand definiert haben. */
function resolve(text: string): string {
  if (!text.includes("&")) return text
  return text.replace(/&(?:#(\d{1,7}|x[\da-fA-F]{1,6});|([^;&<\s]{1,40});)?/g, (_, number: string | undefined, name: string | undefined) => {
    if (name !== undefined) {
      if (!Object.hasOwn(ENTITIES, name)) throw external()
      return ENTITIES[name]
    }
    const code = number === undefined ? 0 : Number(number.startsWith("x") ? `0${number}` : number)
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) throw damaged()
    return String.fromCodePoint(code)
  })
}

const QUOTED = `(?:"[^"]{0,200}"|'[^']{0,200}')`
const DOCTYPE = new RegExp(`^<!DOCTYPE\\s{1,20}([\\w-]{1,40})\\s{1,20}(?:PUBLIC\\s{1,20}(${QUOTED})\\s{1,20}|SYSTEM\\s{1,20})(${QUOTED})\\s{0,20}>`)
/** Übliche Angabe eines Notenprogramms. Geladen wird sie nie. Ergibt den Namen des Wurzelelements und wo es weitergeht. */
function readDoctype(source: string, pos: number): { root: string; end: number } {
  const found = DOCTYPE.exec(source.slice(pos, pos + 700))
  if (!found) throw external()
  const [all, root, open, system] = found
  const known = /^(?:https?:\/\/(?:www\.)?musicxml\.org\/(?:dtds|xsd)\/)?(?:partwise|timewise|container)\.dtd$/.test(system.slice(1, -1))
  if (!known || (open !== undefined && !/^-\/\/Recordare\/\/DTD MusicXML [\d.]{1,5} (?:Partwise|Timewise|Container)\/\/EN$/i.test(open.slice(1, -1)))) throw external()
  return { root, end: pos + all.length }
}

export function readXml(source: string): XmlNode {
  let pos = 0, elements = 0, attributeCount = 0, root: XmlNode | null = null, doctype: string | null = null
  const stack: { node: XmlNode; texts: string[]; length: number }[] = []
  const skip = () => { while (source.charCodeAt(pos) <= 32) pos++ }
  const after = (end: string, from: number): number => {
    const at = source.indexOf(end, from)
    if (at < 0) throw damaged()
    return at
  }
  const readName = (): string => {
    NAME.lastIndex = pos
    const found = NAME.exec(source)
    if (!found) throw damaged()
    pos += found[0].length
    return found[0]
  }
  const addText = (text: string) => {
    if (text.trim() === "") return
    const top = stack.at(-1)
    if (!top) throw damaged()
    top.length += text.length
    if (top.length > MAX_TEXT) throw new MusicXmlError("too_complex")
    top.texts.push(text)
  }
  const readAttributes = (): ReadonlyMap<string, string> => {
    let out: Map<string, string> | null = null
    for (;;) {
      const before = pos
      skip()
      const code = source.charCodeAt(pos)
      if (code === 47 || code === 62) return out ?? NO_ATTRIBUTES
      if (pos === before) throw damaged()
      const name = readName()
      skip()
      if (source[pos++] !== "=") throw damaged()
      skip()
      const quote = source[pos]
      if (quote !== '"' && quote !== "'") throw damaged()
      const end = after(quote, pos + 1)
      if (end - pos > MAX_TEXT) throw new MusicXmlError("too_complex")
      const value = resolve(source.slice(pos + 1, end))
      if (source.slice(pos, end).includes("<")) throw damaged()
      pos = end + 1
      if (name.startsWith("xmlns") && /XInclude/i.test(value)) throw external()
      out ??= new Map()
      if (out.has(name)) throw damaged()
      out.set(name, value)
      if (out.size > MAX_OWN_ATTRIBUTES || ++attributeCount > MAX_ATTRIBUTES) throw new MusicXmlError("too_complex")
    }
  }
  const close = () => {
    const { node, texts } = stack.pop()!
    if (texts.length > 0) node.text = texts.join("").trim()
  }

  skip()
  if (source[pos] !== "<") throw new MusicXmlError("not_musicxml")
  while (pos < source.length) {
    const next = source.indexOf("<", pos)
    const raw = next < 0 ? source.slice(pos) : source.slice(pos, next)
    // Vor dem Ersetzen prüfen: Millionen Zeichenverweise kosten sonst Gigabytes. Leerraum darf lang sein.
    if (raw.length > MAX_TEXT && raw.trim() !== "") throw new MusicXmlError("too_complex")
    addText(resolve(raw))
    if (next < 0) break
    pos = next
    const kind = source[pos + 1]
    if (kind === "?") pos = after("?>", pos + 2) + 2
    else if (kind === "!") {
      if (source.startsWith("<!--", pos)) pos = after("-->", pos + 4) + 3
      else if (source.startsWith("<![CDATA[", pos)) {
        const end = after("]]>", pos + 9)
        addText(source.slice(pos + 9, end))
        pos = end + 3
      } else {
        if (doctype !== null || root) throw external()
        const found = readDoctype(source, pos)
        doctype = found.root
        pos = found.end
      }
    } else if (kind === "/") {
      pos += 2
      const name = readName()
      skip()
      if (source[pos++] !== ">" || stack.at(-1)?.node.name !== name) throw damaged()
      close()
    } else {
      pos++
      const name = readName(), node: XmlNode = { name, attributes: readAttributes(), children: [], text: "" }
      if (name === "include" || name.endsWith(":include")) throw external()
      if (++elements > MAX_ELEMENTS || stack.length >= MAX_DEPTH) throw new MusicXmlError("too_complex")
      const parent = stack.at(-1)
      if (parent) parent.node.children.push(node)
      else if (root) throw damaged()
      else {
        if (doctype !== null && doctype !== name) throw damaged()
        root = node
      }
      const empty = source[pos] === "/"
      if (empty) pos++
      if (source[pos++] !== ">") throw damaged()
      if (!empty) stack.push({ node, texts: [], length: 0 })
    }
  }
  if (!root || stack.length > 0) throw damaged()
  return root
}

export const child = (node: XmlNode | undefined, name: string): XmlNode | undefined => node?.children.find((c) => c.name === name)
export const childrenOf = (node: XmlNode | undefined, name: string): XmlNode[] => node?.children.filter((c) => c.name === name) ?? []
/** Text eines Kinds, `""`: Es fehlt. */
export const textIn = (node: XmlNode | undefined, name: string): string => child(node, name)?.text ?? ""
