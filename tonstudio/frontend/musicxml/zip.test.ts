import { describe, expect, it } from "vitest"
import { MusicXmlError } from "./errors"
import { readScore } from "./readFile"
import { container, fakeZip, join, mxl, type FakeEntry } from "./zip.test.helper"

const XML = "<score-partwise><part-list/></score-partwise>", MB = 1024 * 1024
const code = async (data: ArrayBuffer | Promise<ArrayBuffer>): Promise<string> => {
  try { await readScore(await data) } catch (e) { return e instanceof MusicXmlError ? e.code : `fremd: ${String(e)}` }
  return "gelesen"
}
const head: FakeEntry = { name: "META-INF/container.xml", data: container() }, score: FakeEntry = { name: "score.xml", data: XML }
const withScore = (more: Partial<FakeEntry>) => fakeZip([head, { ...score, ...more }]), withContainer = (data: string) => fakeZip([{ ...head, data }, score])
const plain = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer

describe(".mxl lesen", () => {
  it("gepackt, gespeichert, reines XML: Der Inhalt entscheidet", async () => {
    for (const data of [await mxl(XML), await fakeZip([{ ...head, stored: true }, { ...score, stored: true }]), plain(XML)]) expect((await readScore(data)).name).toBe("score-partwise")
  })
  it("weitere Dateien stören nicht, die Partitur steht unter ihrem Medientyp", async () => {
    const more = container("score.pdf").replace("<rootfile ", '<rootfile media-type="application/pdf" ').replace("</rootfiles>", '<rootfile full-path="score.xml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles>')
    expect(await code(fakeZip([{ ...head, data: more }, { name: "score.pdf", data: "PDF" }, { name: "bilder/", data: "", stored: true }, score]))).toBe("gelesen")
  })
})
describe(".mxl abgelehnt", () => {
  it.each<[string, () => Promise<ArrayBuffer>, string]>([
    ["Zip64 im Schlusssatz", () => fakeZip([head, score], { count: 0xffff }), "archive_unsupported"], ["Zip64-Verweis vor dem Schlusssatz", () => fakeZip([head, score], { before: join([Uint8Array.of(0x50, 0x4b, 6, 7), new Uint8Array(16)]) }), "archive_unsupported"],
    ["Zip64 in einem Eintrag", () => withScore({ extra: Uint8Array.of(1, 0, 0, 0) }), "archive_unsupported"], ["Zip64-Größe", () => withScore({ size: 0xffffffff }), "archive_unsupported"],
    ["verschlüsselt", () => withScore({ flags: 1 }), "archive_encrypted"], ["stark verschlüsselt", () => withScore({ flags: 0x40 }), "archive_encrypted"], ["mehrteilig", () => fakeZip([head, score], { disk: 1 }), "archive_unsupported"], ["fremdes Verfahren", () => withScore({ method: 14 }), "archive_unsupported"],
    ["überlappende Einträge", () => withScore({ offset: 0, name: "META-INF/container.xmk" }), "archive"], ["zwei Einträge auf denselben Daten", () => fakeZip([head, { ...head, name: "META-INF/container.xmL", localName: "META-INF/container.xml", offset: 0 }]), "archive"],
    ["doppelte Namen", () => fakeZip([head, score, score]), "archive"], ["Name im Kopf anders als im Verzeichnis", () => withScore({ localName: "score.xmk" }), "archive"], ["Kopf zeigt ins Leere", () => withScore({ offset: 9_999_999 }), "archive"],
    ["Pfad mit ..", () => fakeZip([head, score, { name: "a/../../x", data: "" }]), "archive_path"], ["absoluter Pfad", () => fakeZip([head, score, { name: "/etc/x", data: "" }]), "archive_path"], ["Laufwerk", () => fakeZip([head, score, { name: "C:x", data: "" }]), "archive_path"], ["Rückstrich", () => fakeZip([head, score, { name: "a\\x", data: "" }]), "archive_path"],
    ["ohne container.xml", () => fakeZip([score]), "archive"], ["rootfile fehlt im Archiv", () => withContainer(container("weg.xml")), "archive"], ["rootfile außerhalb", () => withContainer(container("../score.xml")), "archive_path"], ["rootfile als Adresse", () => withContainer(container("http://x/score.xml")), "archive"], ["container ohne rootfile", () => withContainer("<container/>"), "archive"],
    ["container mit ENTITY", () => withContainer(`<!DOCTYPE container [<!ENTITY a "b">]>${container()}`), "external"], ["Partitur mit externer Entität", () => withScore({ data: `<!DOCTYPE score-partwise [<!ENTITY a SYSTEM "file:///x">]>${XML}` }), "external"],
    ["falsche Prüfsumme", () => withScore({ crc: 1 }), "archive"], ["Größe kleiner behauptet", () => withScore({ size: 5 }), "archive"], ["Größe größer behauptet", () => withScore({ size: 500 }), "archive"], ["kaputte gepackte Daten", () => withScore({ data: "\u0007kaputt", stored: true, method: 8 }), "archive"],
    ["zu viele Einträge", () => fakeZip(Array.from({ length: 1001 }, (_, i) => ({ name: `${i}`, data: "", stored: true }))), "too_complex"], ["behauptete Gesamtgröße", () => fakeZip([head, score, { name: "bild", data: "", size: 200 * MB }]), "too_big"], ["abgeschnitten", async () => (await mxl(XML)).slice(0, -5), "archive"], ["nur PK", async () => plain("PK"), "archive"],
    ["container.xml zu groß", () => withContainer(`${container()}${" ".repeat(70_000)}`), "too_big"], ["score-timewise", () => withScore({ data: "<score-timewise/>" }), "timewise"], ["andere Wurzel", async () => plain("<html/>"), "not_musicxml"],
  ])("%s", async (_, data, wanted) => { expect(await code(data())).toBe(wanted) })
  it("Bombe: 60 MB Nullen, die sich klein machen, brechen beim Mitzählen ab", async () => {
    const data = await withScore({ data: new Uint8Array(60 * MB), size: 100, crc: 0 }); expect(data.byteLength).toBeLessThan(MB / 10)
    const from = performance.now(); expect(await code(data)).toBe("too_big"); expect(performance.now() - from).toBeLessThan(1500)
  })
})
