// Silben eines einzelnen Worts, geschätzt nach der Schreibweise. Gebraucht von syllables.ts. Reine Funktionen.

const VOWELS = "aeiouyäöüàáâãåæèéêëìíîïòóôõøœùúûýÿ"
const VOWEL = new RegExp(`[${VOWELS}]`)
/** Klein, ohne Apostroph, langgezogene Laute gekürzt („oooh“), das u von „qu“ ist kein Selbstlaut */
const plain = (word: string) => word.toLowerCase().replace(/'/g, "").replace(/(.)\1{2,}/gu, "$1$1").replace(/qu/g, "q")
/** „DJ“ buchstabiert man, „hm“ ist eine Silbe. */
const withoutVowels = (word: string) => (word.length > 1 && word === word.toUpperCase() ? [...word].length : 1)

const table = (entries: Record<number, string>) => new Map(Object.entries(entries).flatMap(([n, words]) => words.split(" ").map((w): [string, number] => [plain(w), Number(n)])))

/** Englisches in deutschen Texten und was die Regeln verfehlen */
const GERMAN = table({ 1: "yeah beat beats love time times life dance home pfui hui game games night fire", 2: "naiv baby babe", 3: "naive naiver" })
/** `|` trennt zwei Selbstlaute, die sonst als einer zählten */
const GERMAN_SPLITS: readonly (readonly [RegExp, string])[] = [
  [/^(ge|be)(?=ei[ln]|ehr|erb|erd|end|eng|ur|um|un|inh|imp|irr)/, "$1|"],                // geehrt, beeilen, beurteilen
  [/(famil|lin|lil|ser|akt|fol|stud|öd|^ar|best|glor|kastan|pin|mater|org)ie(?=n?$)/, "$1i|e"],   // Familie, aber Melodie
  [/(?<!^w|sch|^d|^bed|verd)ien$/, "i|en"], [/een$/, "e|en"], [/(mus|kolos|lyc)eum/, "$1e|um"],   // Ferien, Ideen, Museum
  [/([ts])ion/, "$1jon"],                                                               // Na-tion, gesungen zwei Silben
]
const GERMAN_NUCLEUS = new RegExp(`aa|ee|oo|ie|ei|ai|au|eu|äu|oi|ou|[aeo]y|[${VOWELS}]`, "g")

export function germanWord(word: string): number {
  let w = plain(word)
  const known = GERMAN.get(w)
  if (known !== undefined) return known
  if (!VOWEL.test(w)) return withoutVowels(word)
  for (const [from, to] of GERMAN_SPLITS) w = w.replace(from, to)
  return Math.max(1, w.replace(/^y(?=[aeiou])/, "j").match(GERMAN_NUCLEUS)?.length ?? 0)
}

const ENGLISH = table({
  1: "eye eyes", 2: "maybe quiet lion lions science create creates poem poems poet naked wicked cruel ruin fuel argue doing",
  3: "idea ideas area video videos stereo created element", 4: "reality",
})
const ENGLISH_NUCLEUS = new RegExp(`[${VOWELS}]+`, "g")
/** So lang ist kein Wort. Die Regeln unten brauchten dafür quadratisch viel Zeit. */
const ENDLESS = 60

export function englishWord(word: string): number {
  let w = plain(word)
  const known = ENGLISH.get(w)
  if (known !== undefined) return known
  if (!VOWEL.test(w)) return withoutVowels(word)
  if (w.length > ENDLESS) return w.match(ENGLISH_NUCLEUS)!.length
  const more = /(?:th|s)m$/.test(w) || /[dst]n't$/i.test(word) ? 1 : 0          // rhythm, didn't
  // Stummes e in der Mitte: something, lonely, every
  w = w.replace(/^every/, "evry").replace(/^(som|hom|lif|tim|fir|lov)e(?=[a-z]{3})/, "$1").replace(/([aeiouy][^aeiouy]+)e(?=(?:ly|less|ness|ful|ment)$)/, "$1")
  // … und am Ende: loved, makes, time, aber wanted, roses, table
  if (/[aeiou]yed$/.test(w)) w = w.slice(0, -2)
  else if (/[^aeiouy]ed$/.test(w)) { if (!/(?:[td]|[^aeiouy]r|[^aeiouy]l)ed$/.test(w) && /[aeiouy].*ed$/.test(w)) w = w.slice(0, -2) }
  else if (/[aeiouy].*[^aeiouy]es$/.test(w)) { if (!/(?:[sxzcg]|[cs]h|[^aeiouy]l)es$/.test(w)) w = w.slice(0, -2) }
  else if (/[aeioun]gue$/.test(w)) w = w.slice(0, -2)
  else if (/[aeiouy].*[^aeiouy]e$/.test(w) && !/[^aeiouy]le$/.test(w)) w = w.slice(0, -1)
  // Zwei Selbstlaute, zwei Silben: going, anyone, player, radio, usual
  w = w.replace(/([aeiouy])ing(s?)$/, "$1|ing$2").replace(/yon$/, "y|on").replace(/([aeiou])y(?=[aeiou])/g, "$1|j")
    .replace(/([^tcsglnaeiouy|])i(?=[aou])/g, "$1i|").replace(/([dtsn])u(?=a)/g, "$1u|").replace(/^y(?=[aeiou])/, "j")
  return Math.max(1, more + (w.match(ENGLISH_NUCLEUS)?.length ?? 0))
}
