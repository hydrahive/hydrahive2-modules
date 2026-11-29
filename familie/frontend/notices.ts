/** Hinweistexte der Familienseite für Nicht-Admins (eigene Datei, damit Tests nicht die ganze Seite laden müssen). */

type Translate = (key: string) => string

/**
 * Hinweis für Nicht-Admins, die schon zur Familie gehören (verknüpft), aber noch keinen Kalender sehen:
 * „gehörst nicht zur Familie“ wäre hier falsch (Review 40bf1c16), richtig ist „es gibt noch keinen Kalender“.
 * Wer nicht verknüpft ist, bekommt die Seite gar nicht bis hierher (`notLinked`-Zweig der Seite zeigt `notLinkedTitle`/`notLinkedHint` selbst).
 */
export function memberNoticeKeys(t: Translate): { title: string; hint: string } {
  return { title: t("setupFirstTitle"), hint: t("noCalendarMemberHint") }
}
