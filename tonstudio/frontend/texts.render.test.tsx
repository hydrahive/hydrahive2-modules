// Eigene Datei, also eigene i18n-Instanz: Hier meldet nur die Seite selbst ihre Texte an. Ruft ein anderer Test in
// derselben Datei registerTonstudioTexts() auf, fiele ein vergessener Aufruf in der Seite nicht auf.
import { renderToStaticMarkup } from "react-dom/server"
import { MemoryRouter } from "react-router-dom"
import { beforeAll, expect, it } from "vitest"
import i18n, { changeLanguage, i18nReady } from "@/i18n"
import { de, en } from "./texts"

let TonstudioPage: typeof import("./TonstudioPage").TonstudioPage
// Das Laden der ganzen Oberfläche dauert auf langsamen Rechnern länger als ein Test darf. Geprüft wird das Rendern danach.
beforeAll(async () => {
  await i18nReady
  expect(i18n.exists("easy_start_title", { ns: "tonstudio", lng: "de" })).toBe(false);
  ({ TonstudioPage } = await import("./TonstudioPage"))
}, 60_000)

it("schon das erste Rendern zeigt Texte statt Schlüssel, auch nach dem Sprachwechsel", async () => {
  for (const [lng, texte] of [["de", de], ["en", en], ["de", de]] as const) {
    await changeLanguage(lng)
    const seite = renderToStaticMarkup(<MemoryRouter><TonstudioPage /></MemoryRouter>)
    for (const text of [texte.easy_start_title, texte.easy_build, texte.easy_pads]) expect(seite).toContain(text)
    expect(seite).not.toMatch(/easy_\w+/)
  }
})
