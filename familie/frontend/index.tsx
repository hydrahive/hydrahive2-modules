import { FamiliePage } from "./FamiliePage"
import { texts } from "./texts"

export const routes = [
  { path: "/familie", element: <FamiliePage /> },
]

export const nav = [
  {
    path: "/familie",
    icon: "CalendarHeart",
    labelKey: "familie",
    group: "working", area: "zuhause",
    roles: [] as ("admin" | "user")[],
    cockpit: true,
  },
]

export const i18n = {
  de: { familie: texts.de },
  en: { familie: texts.en },
}
