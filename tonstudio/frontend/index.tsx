import { lazyPage } from "@/shared/lazyPage"

// Erst beim Öffnen laden, damit das Start-Bundle des Kerns klein bleibt.
const TonstudioPage = lazyPage(() => import("./TonstudioPage"), "TonstudioPage")

export const routes = [{ path: "/tonstudio", element: <TonstudioPage /> }]
export const nav = [{ path: "/tonstudio", icon: "AudioLines", labelKey: "tonstudio", group: "working", area: "medien", roles: [], cockpit: true }]

// Nur was das Menü braucht (nav-label.ts im Kern). Alle anderen Texte stehen in texts.ts und laden mit der Seite.
export const i18n = {
  de: { tonstudio: { tonstudio: "Tonstudio", title: "Tonstudio" } },
  en: { tonstudio: { tonstudio: "Sound studio", title: "Sound studio" } },
}
