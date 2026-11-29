import { FamiliePage } from "./FamiliePage"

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
  de: {
    familie: {
      familie: "Familie",
      title: "Familie",
      subtitle: "Personen, Kalender und Termine der Familie an einem Ort",
      loading: "Familie wird geladen …",
      retry: "Neu laden",
      error: "Die Familie konnte nicht geladen werden.",
      notLinkedTitle: "Du gehörst noch nicht zur Familie",
      notLinkedHint: "Bitte einen Admin, dich zur Familie hinzuzufügen.",
      placeholderTitle: "Der Familienkalender kommt bald",
      placeholderHint: "Hier erscheinen bald Kalender und Termine der ganzen Familie.",
      youAre: "Du bist {{name}}",
    },
  },
  en: {
    familie: {
      familie: "Family",
      title: "Family",
      subtitle: "People, calendars and events of the family in one place",
      loading: "Loading family …",
      retry: "Reload",
      error: "The family could not be loaded.",
      notLinkedTitle: "You are not part of the family yet",
      notLinkedHint: "Please ask an admin to add you to the family.",
      placeholderTitle: "The family calendar is coming soon",
      placeholderHint: "Calendars and events of the whole family will show up here soon.",
      youAre: "You are {{name}}",
    },
  },
}
