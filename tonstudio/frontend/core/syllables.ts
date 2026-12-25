// Silben je Zeile Liedtext, Deutsch und Englisch. Das ist eine SCHÄTZUNG nach Regeln, kein Wörterbuch: Fremdwörter, Namen und
// Abkürzungen können danebenliegen. Reine Funktionen.
import { markerName } from "./lyrics"
import { englishWord, germanWord } from "./syllableWords"

export const SYLLABLE_LANGUAGES = ["de", "en"] as const
export type SyllableLanguage = (typeof SYLLABLE_LANGUAGES)[number]

interface Numbers {
  /** 0 bis 19 */
  small: readonly number[]
  /** Zehner ab 20 */
  tens: readonly number[]
  /** „und“ zwischen Einer und Zehner */
  joint: number
  /** „ein“ vor hundert und tausend. Im Deutschen fällt es beim Singen meist weg. */
  one: number
  /** „Komma“ oder „point“ */
  point: number
  group: "." | ","
}
const NUMBERS: Record<SyllableLanguage, Numbers> = {
  de: { small: [1, 1, 1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2], tens: [2, 2, 2, 2, 2, 2, 2, 2], joint: 1, one: 0, point: 2, group: "." },
  en: { small: [2, 1, 1, 1, 1, 1, 1, 2, 1, 1, 1, 3, 1, 2, 2, 2, 2, 3, 2, 2], tens: [2, 2, 2, 2, 2, 3, 2, 2], joint: 0, one: 1, point: 1, group: "," },
}

/** 0 bis 999.999 */
function numberSyllables(n: number, language: SyllableLanguage): number {
  const { small, tens, joint, one } = NUMBERS[language]
  if (n < 20) return small[n]
  if (n < 100) return tens[Math.floor(n / 10) - 2] + (n % 10 > 0 ? joint + small[n % 10] : 0)
  const rest = (value: number) => (value > 0 ? numberSyllables(value, language) : 0)
  const many = (count: number) => (count === 1 ? one : numberSyllables(count, language)) + 2          // hundert, tausend
  // Jahreszahlen: neunzehnhundertneunundneunzig, nineteen ninety-nine, twenty twenty-four
  const pair = Math.floor(n / 100), year = (n >= 1100 && n < 2000) || (language === "en" && n >= 2010 && n < 2100)
  if (year) return numberSyllables(pair, language) + (language === "de" || n % 100 === 0 ? 2 : n % 100 < 10 ? 1 : 0) + rest(n % 100)
  return n < 1000 ? many(pair) + rest(n % 100) : many(Math.floor(n / 1000)) + rest(n % 1000)
}

/** Ziffern, auch mit Punkt oder Komma darin. Lange Nummern und solche mit Null vorn liest man Ziffer für Ziffer. */
function digitSyllables(text: string, language: SyllableLanguage): number {
  const { small, group, point } = NUMBERS[language]
  const single = (digits: string) => [...digits].reduce((sum, d) => sum + small[Number(d)], 0)
  const whole = (digits: string) => (digits.length > 6 || (digits.length > 1 && digits.startsWith("0")) ? single(digits) : numberSyllables(Number(digits), language))
  const parts = text.split(/[.,]/), marks = text.replace(/\d/g, "")
  if (parts.length === 1) return whole(text)
  if ([...marks].every((m) => m === group) && parts[0].length <= 3 && parts.slice(1).every((p) => p.length === 3)) return whole(parts.join(""))
  if (parts.length === 2 && marks !== group) return whole(parts[0]) + point + single(parts[1])
  return parts.reduce((sum, p) => sum + whole(p), 0)          // 24.12.
}

const SIGNS: Record<string, number> = { "&": 1, "%": 2 }
const TOKEN = /\d+(?:[.,]\d+)*|\p{L}[\p{L}\p{M}]*(?:'\p{L}+)*|[&%]/gu

/**
 * Geschätzte Silben einer Zeile. Bindestriche trennen Wörter, Hintergrundgesang in runden Klammern zählt mit, Hinweise in
 * eckigen nicht. `null`: Marke, Leerzeile oder nur Satzzeichen.
 */
export function estimateSyllables(line: string, language: SyllableLanguage): number | null {
  if (markerName(line) !== null) return null
  const clean = line.normalize("NFC").replace(/\[[^[\]]*\]/g, " ").replace(/[\u00ad\u200b-\u200d\ufeff]/g, "").replace(/[’‘ʼ`´]/g, "'").replace(/'n'/gi, " n ")
  let sum = 0, words = 0, numberEnd = -1
  for (const { 0: token, index } of clean.matchAll(TOKEN)) {
    words++
    if (/\d/.test(token)) { sum += digitSyllables(token, language); numberEnd = index + token.length }
    else if (Object.hasOwn(SIGNS, token)) sum += SIGNS[token]
    // „90s“ und „2nd“: Die Endung ist keine eigene Silbe, bei „90er“ schon.
    else if (index !== numberEnd || /[aeiou]/i.test(token)) sum += language === "de" ? germanWord(token) : englishWord(token)
  }
  return words > 0 ? sum : null
}

/** Schätzung für jede Zeile des Textes, in derselben Reihenfolge */
export const estimateLines = (text: string, language: SyllableLanguage): (number | null)[] => text.split("\n").map((line) => estimateSyllables(line, language))
