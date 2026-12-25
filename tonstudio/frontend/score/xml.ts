// XML schreiben. Namen und Texte stammen oft aus fremden MIDI-Dateien, darum geht jeder Text durch `escapeXml`. Reine Funktionen.
import { noControls } from "../midi/text"

/** In XML 1.0 verboten, auch maskiert: halbe Ersatzpaare und zwei Zeichen am Ende der Grundebene */
const FORBIDDEN = /[\ud800-\udfff\ufffe\uffff]/gu
const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }

/** Text in einer Zeile, ohne Steuerzeichen, maskiert */
export const escapeXml = (text: string): string => noControls(text.replace(/\s+/g, " ")).replace(FORBIDDEN, "").trim().replace(/[&<>"']/g, (c) => ENTITIES[c])

type Attributes = Record<string, string | number | undefined>
const attributes = (all: Attributes): string => Object.entries(all).map(([name, value]) => (value === undefined ? "" : ` ${name}="${escapeXml(String(value))}"`)).join("")

/** Element mit fertigem XML darin. Ohne Inhalt schließt es sich selbst. */
export const el = (name: string, inner: string | readonly string[] = "", all: Attributes = {}): string => {
  const body = typeof inner === "string" ? inner : inner.join("")
  return body === "" ? `<${name}${attributes(all)}/>` : `<${name}${attributes(all)}>${body}</${name}>`
}
/** Element mit Text oder Zahl */
export const leaf = (name: string, value: string | number, all: Attributes = {}): string => `<${name}${attributes(all)}>${escapeXml(String(value))}</${name}>`
