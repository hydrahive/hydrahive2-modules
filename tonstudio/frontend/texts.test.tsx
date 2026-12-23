// Die Texte laden mit der Seite nach (Start-Bundle). Geprüft: beide Sprachen gleich, kein benutzter Schlüssel fehlt,
// und schon das erste Rendern zeigt Texte statt Schlüssel.
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it } from "vitest"
import i18n, { changeLanguage, i18nReady } from "@/i18n"
import { i18n as startTexte } from "./index"
import { GROUPS } from "./libraryView"
import { de, en, registerTonstudioTexts } from "./texts"

const QUELLEN = [...readdirSync(__dirname), ...readdirSync(join(__dirname, "studio")).map((n) => `studio/${n}`)]
  .filter((n) => /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n))
  .map((n) => ({ n, text: readFileSync(join(__dirname, n), "utf8") }))
  .filter(({ text }) => text.includes('useTranslation("tonstudio")'))

// Zusammengesetzte Schlüssel: jede Vorlage im Code braucht hier ihre möglichen Werte.
const VORLAGEN: Record<string, string[]> = {
  "group_${g}": GROUPS,
  "origin_${item.origin}": ["generated", "upload", "project"],
  "midi_step_${step}": ["read", "upload", "create"],
  "view_${v}": ["studio", "library"],
}

function benutzt(): string[] {
  return QUELLEN.flatMap(({ n, text }) => [...text.matchAll(/\bt\(\s*(?:"([^"]+)"|`([^`]+)`|([^\s)]))/g)].flatMap((m) => {
    if (m[1]) return [m[1]]
    const werte = m[2] ? VORLAGEN[m[2]] : undefined
    if (!werte) throw new Error(`${n}: Schlüssel nicht prüfbar: ${m[0]}`)
    return werte.map((w) => m[2].replace(/\$\{[^}]+\}/, w))
  }))
}

describe("Texte (tonstudio)", () => {
  it("de und en haben dieselben Schlüssel, keiner ist leer", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(de).sort())
    expect([...Object.values(de), ...Object.values(en)].filter((v) => !v.trim())).toEqual([])
  })

  it("jeder in der Oberfläche benutzte Schlüssel existiert", () => {
    const da = new Set([...Object.keys(de), ...Object.keys(startTexte.de.tonstudio)])
    const schluessel = [...new Set(benutzt())]
    expect(QUELLEN.length).toBeGreaterThanOrEqual(5)
    expect(schluessel.length).toBeGreaterThan(40)
    expect(schluessel.filter((k) => !da.has(k) && !(da.has(`${k}_one`) && da.has(`${k}_other`)))).toEqual([])
  })

  it("im Start stehen nur die Menü-Texte", () => {
    for (const lng of ["de", "en"] as const) {
      expect(Object.keys(startTexte[lng].tonstudio).sort()).toEqual(["title", "tonstudio"])
    }
    const index = readFileSync(join(__dirname, "index.tsx"), "utf8")
    expect([...index.matchAll(/^import .* from "([^"]+)"/gm)].map((m) => m[1])).toEqual(["@/shared/lazyPage"])
  })

  it("Menü-Texte bleiben beim Nachladen erhalten", () => {
    registerTonstudioTexts()
    expect(i18n.getFixedT("de", "tonstudio")("title")).toBe("Tonstudio")
    expect(i18n.getFixedT("en", "tonstudio")("title")).toBe("Sound studio")
  })

  it("schon das erste Rendern zeigt Texte, auch nach dem Sprachwechsel", async () => {
    await i18nReady
    const { TonstudioPage } = await import("./TonstudioPage")
    const html = () => renderToStaticMarkup(<MemoryRouter><TonstudioPage /></MemoryRouter>)
    for (const [lng, texte] of [["de", de], ["en", en], ["de", de]] as const) {
      await changeLanguage(lng)
      const seite = html()
      expect(seite).toContain(texte.no_projects)
      expect(seite).toContain(texte.m1_hint)
      expect(seite).not.toMatch(/m1_hint|no_projects|select_project/)
    }
  })
})
