// Zeilenvergleich zweier Texte als reine Funktion. Gesucht ist die längste gemeinsame Folge von Zeilen. Genau gerechnet wird nur
// bis zu einer festen Zahl von Schritten, damit auch höchstlange Texte die Seite nicht aufhalten. Darüber teilen Zeilen, die auf
// beiden Seiten genau einmal stehen, den Text in kleinere Stücke. Was dann noch zu groß ist, gilt als ganz entfernt und neu.

export interface DiffLine {
  kind: "same" | "added" | "removed"
  text: string
}

/** So viele Felder darf die genaue Rechnung im ganzen Vergleich füllen, das dauert rund 10 ms. */
const MAX_CELLS = 2_000_000
/** So oft wird höchstens ineinander geteilt. */
const MAX_DEPTH = 8

/** Zeile in `before` und ihre Entsprechung in `after` */
type Pair = [number, number]
/** Zeilen als Nummern, gleiche Zeilen haben dieselbe. `at`: Stelle im ganzen Text */
interface Side {
  ids: number[]
  at: number[]
}

/** Ein leerer Text hat keine Zeile, wie beim Zählen auf dem Server. */
const linesOf = (text: string): string[] => (text === "" ? [] : text.split("\n"))

/**
 * Zeilen in Lesereihenfolge, an einer geänderten Stelle zuerst die entfernten. `same` und `removed` ergeben zusammen genau
 * `before`, `same` und `added` genau `after`.
 */
export function lineDiff(before: string, after: string): DiffLine[] {
  const old = linesOf(before), next = linesOf(after)
  const out: DiffLine[] = []
  let i = 0, j = 0
  const upTo = (a: number, b: number) => {
    while (i < a) out.push({ kind: "removed", text: old[i++] })
    while (j < b) out.push({ kind: "added", text: next[j++] })
  }
  for (const [a, b] of commonLines(old, next)) {
    upTo(a, b)
    out.push({ kind: "same", text: old[a] })
    i = a + 1
    j = b + 1
  }
  upTo(old.length, next.length)
  return out
}

/** Zeile oder Lücke mit so vielen gleichen Zeilen */
export type FoldedLine = DiffLine | { kind: "gap"; count: number }

/** Lässt gleiche Zeilen weg, außer `around` davor und dahinter. Eine einzelne bliebe als Lücke genauso lang und steht darum da. */
export function foldDiff(lines: readonly DiffLine[], around = 2): FoldedLine[] {
  const out: FoldedLine[] = []
  for (let i = 0; i < lines.length;) {
    let end = i
    while (end < lines.length && lines[end].kind === "same") end++
    if (end === i) { out.push(lines[i++]); continue }
    const from = i === 0 ? i : Math.min(end, i + around), to = end === lines.length ? end : Math.max(from, end - around)
    if (to - from > 1) out.push(...lines.slice(i, from), { kind: "gap", count: to - from }, ...lines.slice(to, end))
    else out.push(...lines.slice(i, end))
    i = end
  }
  return out
}

function commonLines(old: string[], next: string[]): Pair[] {
  const numbers = new Map<string, number>()
  const number = (line: string) => {
    let id = numbers.get(line)
    if (id === undefined) numbers.set(line, id = numbers.size)
    return id
  }
  const a = old.map(number), b = next.map(number)
  const inA = new Set(a), inB = new Set(b)
  // Was nur auf einer Seite steht, ist sicher entfernt oder neu und muss nicht mitgerechnet werden.
  const left = side(a, inB), right = side(b, inA)
  const out: Pair[] = []
  match(left, right, 0, left.ids.length, 0, right.ids.length, 0, { cells: MAX_CELLS }, out)
  return out
}

function side(ids: number[], known: Set<number>): Side {
  const at = ids.flatMap((id, i) => (known.has(id) ? [i] : []))
  return { ids: at.map((i) => ids[i]), at }
}

/** Hängt die Paare des Ausschnitts der Reihe nach an `out`. */
function match(a: Side, b: Side, a0: number, a1: number, b0: number, b1: number, depth: number, budget: { cells: number }, out: Pair[]): void {
  while (a0 < a1 && b0 < b1 && a.ids[a0] === b.ids[b0]) out.push([a.at[a0++], b.at[b0++]])
  let tail = 0
  while (a0 < a1 - tail && b0 < b1 - tail && a.ids[a1 - 1 - tail] === b.ids[b1 - 1 - tail]) tail++
  const [aEnd, bEnd] = [a1 - tail, b1 - tail]
  const cells = (aEnd - a0) * (bEnd - b0)
  if (cells > 0 && cells <= budget.cells) {
    budget.cells -= cells
    exact(a, b, a0, aEnd, b0, bEnd, out)
  } else if (cells > 0 && depth < MAX_DEPTH) {
    const found = anchors(a, b, a0, aEnd, b0, bEnd)
    let [x, y] = [a0, b0]
    for (const [i, j] of found) {
      match(a, b, x, i, y, j, depth + 1, budget, out)
      out.push([a.at[i], b.at[j]])
      x = i + 1
      y = j + 1
    }
    if (found.length > 0) match(a, b, x, aEnd, y, bEnd, depth + 1, budget, out)
  }
  for (let k = tail; k > 0; k--) out.push([a.at[a1 - k], b.at[b1 - k]])
}

/** Längste gemeinsame Folge, Feld für Feld. Kürzer als 65.536 ist sie immer, weil `MAX_CELLS` die kürzere Seite begrenzt. */
function exact(a: Side, b: Side, a0: number, a1: number, b0: number, b1: number, out: Pair[]): void {
  const width = b1 - b0 + 1
  const best = new Uint16Array((a1 - a0 + 1) * width)
  for (let i = a1 - 1; i >= a0; i--) {
    const row = (i - a0) * width
    for (let j = b1 - 1; j >= b0; j--) {
      const cell = row + j - b0
      best[cell] = a.ids[i] === b.ids[j] ? best[cell + width + 1] + 1 : Math.max(best[cell + width], best[cell + 1])
    }
  }
  for (let i = a0, j = b0; i < a1 && j < b1;) {
    const cell = (i - a0) * width + j - b0
    if (a.ids[i] === b.ids[j]) out.push([a.at[i++], b.at[j++]])
    else if (best[cell + width] >= best[cell + 1]) i++
    else j++
  }
}

/** Zeilen, die in beiden Ausschnitten genau einmal stehen, davon die längste Folge, die auf beiden Seiten in derselben Reihenfolge steht */
function anchors(a: Side, b: Side, a0: number, a1: number, b0: number, b1: number): Pair[] {
  const inA = once(a, a0, a1), inB = once(b, b0, b1)
  const ends: { pair: Pair; before: number }[] = [], piles: number[] = []          // `piles[n]`: bestes Ende einer Folge aus n + 1 Zeilen
  for (const [id, i] of inA) {
    const j = inB.get(id)
    if (i < 0 || j === undefined || j < 0) continue
    let low = 0, high = piles.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (ends[piles[middle]].pair[1] < j) low = middle + 1
      else high = middle
    }
    ends.push({ pair: [i, j], before: low > 0 ? piles[low - 1] : -1 })
    piles[low] = ends.length - 1
  }
  const out: Pair[] = []
  for (let k = piles.at(-1) ?? -1; k >= 0; k = ends[k].before) out.push(ends[k].pair)
  return out.reverse()
}

/** Stelle jeder Zeile, der Reihe nach, −1: Sie steht mehrmals da */
function once({ ids }: Side, from: number, to: number): Map<number, number> {
  const out = new Map<number, number>()
  for (let i = from; i < to; i++) out.set(ids[i], out.has(ids[i]) ? -1 : i)
  return out
}
