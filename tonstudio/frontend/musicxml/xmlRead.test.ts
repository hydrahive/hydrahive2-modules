import { describe, expect, it } from "vitest"
import { MusicXmlError } from "./errors"
import { decodeXml, MAX_XML_MB, readXml, textIn } from "./xmlRead"

const code = (run: () => unknown): string => {
  try { run() } catch (e) { return e instanceof MusicXmlError ? e.code : `fremd: ${String(e)}` }
  return "gelesen"
}
const DOC = '"-//Recordare//DTD MusicXML 4.0 Partwise//EN"'

describe("XML lesen", () => {
  it("Verschachtelung, Attribute mit beiden Anführungszeichen, leere Elemente, Kommentare, CDATA, Anweisungen", () => {
    const root = readXml(`<?xml version="1.0"?><!-- <a> --><r a="1" b='x"y' ><!-- - --><?pi <z> ?><k>  Hal<![CDATA[<b>&amp;]]>lo </k><leer/><leer x="&#228;&lt;"  /></r>\n<!-- Ende -->`)
    expect([root.name, [...root.attributes], textIn(root, "k"), root.children.map((c) => c.name), root.children[2].attributes.get("x")]).toEqual(["r", [["a", "1"], ["b", 'x"y']], "Hal<b>&amp;lo", ["k", "leer", "leer"], "ä<"])
  })
  it("Zeichenverweise und die fünf eingebauten Namen", () => { expect(readXml("<r>&amp;&lt;&gt;&quot;&apos;&#65;&#x1F3B5;</r>").text).toBe("&<>\"'A🎵") })
  it("UTF-8 mit und ohne Kennung, UTF-16 in beiden Richtungen", () => {
    const text = "<r>äö🎵</r>", wide = (little: boolean) => { const v = new DataView(new ArrayBuffer(2 + text.length * 2)); v.setUint16(0, 0xfeff, little); [...Array(text.length).keys()].forEach((i) => v.setUint16(2 + i * 2, text.charCodeAt(i), little)); return new Uint8Array(v.buffer) }
    for (const data of [new TextEncoder().encode(text), new TextEncoder().encode(`\ufeff${text}`), wide(true), wide(false)]) expect(readXml(decodeXml(data)).text).toBe("äö🎵")
  })
  it.each([`PUBLIC ${DOC} "http://www.musicxml.org/dtds/partwise.dtd"`, `PUBLIC '-//Recordare//DTD MusicXML 3.1 Partwise//EN' 'partwise.dtd'`, `SYSTEM "http://www.musicxml.org/dtds/partwise.dtd"`])("übliche DOCTYPE: %s", (x) => {
    expect(readXml(`<!DOCTYPE score-partwise ${x}>\n<score-partwise/>`).name).toBe("score-partwise")
  })
})

describe("Abgelehnt", () => {
  it.each([
    ["interner Teil", `<!DOCTYPE r [<!ELEMENT r ANY>]><r/>`, "external"], ["ENTITY intern", `<!DOCTYPE r [<!ENTITY a "b">]><r>&a;</r>`, "external"],
    ["ENTITY auf eine Datei", `<!DOCTYPE r [<!ENTITY a SYSTEM "file:///etc/hostname">]><r>&a;</r>`, "external"], ["Parameter-Entität", `<!DOCTYPE r [<!ENTITY % a SYSTEM "http://x/y"> %a;]><r/>`, "external"],
    ["interner Teil hinter der üblichen Adresse", `<!DOCTYPE score-partwise PUBLIC ${DOC} "partwise.dtd" [<!ENTITY a "b">]><score-partwise/>`, "external"],
    ["fremde SYSTEM-Adresse", `<!DOCTYPE score-partwise SYSTEM "http://boese.example/partwise.dtd"><score-partwise/>`, "external"], ["Datei als SYSTEM-Adresse", `<!DOCTYPE score-partwise PUBLIC ${DOC} "file:///partwise.dtd"><score-partwise/>`, "external"],
    ["fremde PUBLIC-Kennung", `<!DOCTYPE score-partwise PUBLIC "-//W3C//DTD XHTML 1.0//EN" "partwise.dtd"><score-partwise/>`, "external"], ["DOCTYPE ohne Adresse", "<!DOCTYPE r><r/>", "external"],
    ["zwei DOCTYPE", `${`<!DOCTYPE r SYSTEM "partwise.dtd">`.repeat(2)}<r/>`, "external"], ["DOCTYPE im Inhalt", `<r><!DOCTYPE r SYSTEM "partwise.dtd"></r>`, "external"], ["ENTITY im Inhalt", `<r><!ENTITY a "b"></r>`, "external"],
    ["unbekannte Entität", "<r>&nbsp;</r>", "external"], ["unbekannte Entität im Attribut", `<r a="&b;"/>`, "external"], ["Entität wie eine eingebaute Eigenschaft", "<r>&constructor;</r>", "external"],
    ["xi:include", `<r xmlns:xi="http://www.w3.org/2001/XInclude"><xi:include href="x.xml"/></r>`, "external"], ["include unter anderem Namen", `<r><y:include href="x.xml"/></r>`, "external"], ["XInclude-Namensraum allein", `<r xmlns:q="http://www.w3.org/2001/XInclude"/>`, "external"],
    ["DOCTYPE passt nicht zur Wurzel", `<!DOCTYPE score-partwise SYSTEM "partwise.dtd"><r/>`, "damaged"],
    ["kein XML", "MThd", "not_musicxml"], ["nicht geschlossen", "<r><a></r>", "damaged"], ["abgeschnitten", "<r><a", "damaged"], ["zwei Wurzeln", "<r/><r/>", "damaged"], ["Text hinter der Wurzel", "<r/>x", "damaged"], ["doppeltes Attribut", `<r a="1" a="2"/>`, "damaged"],
    ["Attribut ohne Anführungszeichen", "<r a=1/>", "damaged"], ["Attribute ohne Abstand", `<r a="1"b="2"/>`, "damaged"], ["offener Kommentar", "<r><!-- </r>", "damaged"], ["offenes CDATA", "<r><![CDATA[ </r>", "damaged"], ["einzelnes &", "<r>a & b</r>", "damaged"],
    ["Zeichen 0", "<r>&#0;</r>", "damaged"], ["halbes Ersatzpaar", "<r>&#xD800;</r>", "damaged"], ["Zeichen zu groß", "<r>&#x110000;</r>", "damaged"], ["< im Attribut", `<r a="<"/>`, "damaged"], ["leer", "", "not_musicxml"],
  ])("%s", (_, xml, wanted) => { expect(code(() => readXml(xml))).toBe(wanted) })
  it("Zeichensätze: leer, Latin-1, UTF-32, UTF-16 ohne Kennung, kaputtes UTF-8, zu groß", () => {
    const latin = Uint8Array.from('<?xml version="1.0" encoding="ISO-8859-1"?><r>\xe4</r>', (c) => c.charCodeAt(0)), read = (...b: number[]) => code(() => decodeXml(Uint8Array.from(b)))
    expect([read(), code(() => decodeXml(latin)), read(0xff, 0xfe, 0, 0), read(0, 60, 0, 114), read(60, 0, 114, 0), read(60, 0xc3, 60), code(() => decodeXml(new Uint8Array(MAX_XML_MB * 1024 * 1024 + 1)))]).toEqual(["empty", "encoding", "encoding", "encoding", "encoding", "damaged", "too_big"])
  })
  it("Grenzen: Tiefe, Zahl der Elemente und Attribute, Textlänge", () => {
    const deep = (n: number) => "<a>".repeat(n) + "</a>".repeat(n)
    expect([code(() => readXml(deep(64))), code(() => readXml(deep(65))), code(() => readXml("<a>".repeat(400_000)))]).toEqual(["gelesen", "too_complex", "too_complex"])
    expect(code(() => readXml(`<r ${Array.from({ length: 65 }, (_, i) => `a${i}="1"`).join(" ")}/>`))).toBe("too_complex"); expect(code(() => readXml(`<r>${"x".repeat(100_001)}</r>`))).toBe("too_complex"); expect(code(() => readXml(`<r a="${"x".repeat(100_001)}"/>`))).toBe("too_complex")
  })
  it("sehr langer Text wird abgelehnt, bevor Zeichenverweise ersetzt werden, Leerraum darf lang sein", () => {
    const from = performance.now(); expect(code(() => readXml(`<r>${"&amp;".repeat(6_000_000)}</r>`))).toBe("too_complex"); expect(performance.now() - from).toBeLessThan(300)
    expect(code(() => readXml(`<r>${" ".repeat(200_000)}<a/></r>`))).toBe("gelesen")
  })
  it("Zahl der Elemente", () => { expect(code(() => readXml(`<r>${"<a/>".repeat(1_500_000)}</r>`))).toBe("too_complex") })
  it("Laufzeit wächst nur mit der Länge, auch bei bösartigem Aufbau", () => {
    const n = 300_000, from = performance.now()
    for (const x of [`<r ${" ".repeat(n)}`, `<r>${"&".repeat(n)}`, `<r a="${"&#".repeat(n / 2)}`, `<${"a".repeat(n)}`, `<!DOCTYPE ${" ".repeat(n)}`, `<r>${"<!--".repeat(n / 4)}`, `<r>${"]]>".repeat(n / 3)}`, `<r>${"&aaaa".repeat(n / 5)}`]) expect(code(() => readXml(x))).not.toMatch(/gelesen|fremd/)
    expect(performance.now() - from).toBeLessThan(1000)
  })
})
