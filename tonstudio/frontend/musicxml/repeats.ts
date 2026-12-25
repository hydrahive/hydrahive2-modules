// Wiederholungen und Häuser ausspielen: aus den Zeichen im Notentext wird die Folge der Takte, wie sie klingt. Reine Funktionen.
import { MusicXmlError } from "./errors"

export interface RepeatMarks {
  /** Hier beginnt eine Wiederholung. */
  forward: boolean
  /** Hier endet sie: so oft wird insgesamt gespielt, 0: nicht */
  times: number
  /** Haus, das hier beginnt: für diese Durchgänge */
  ending: number[] | null
  /** Hier endet das Haus. */
  endingStop: boolean
}
/** Mehr Takte ergibt kein Song, der sich noch bearbeiten lässt. */
export const MAX_PLAYED_BARS = 10_000

/** Letzter Takt des Hauses ab `from`. Fehlt sein Ende-Zeichen, reicht das erste bis zur Wiederholung und jedes weitere einen Takt. */
function houseEnd(marks: readonly RepeatMarks[], from: number, later: boolean): number {
  let turn = -1
  for (let i = from; i < marks.length && (i === from || !marks[i].ending); i++) {
    if (marks[i].endingStop) return i
    if (turn < 0 && marks[i].times > 0) turn = i
  }
  return later || turn < 0 ? from : turn
}

/** Folge der Takte ab 0. `unclear`: So viele Takte kämen nie an die Reihe. Dann passt etwas nicht, und es geht einmal von vorn bis hinten. */
export function playOrder(marks: readonly RepeatMarks[]): { order: number[]; unclear: number } {
  // Häuser, die aneinandergrenzen, gehören zusammen: ihre höchste Nummer und wie viele es sind.
  const houses: ({ numbers: number[]; group: { most: number; count: number } } | null)[] = []
  let open: (typeof houses)[number] = null, until = -1
  marks.forEach(({ ending }, i) => {
    if (ending) {
      const group: { most: number; count: number } = open?.group ?? houses.at(-1)?.group ?? { most: 0, count: 0 }
      group.most = Math.max(group.most, ...ending)
      group.count++
      until = houseEnd(marks, i, group.count > 1)
      open = { numbers: ending, group }
    }
    houses.push(open)
    if (i === until) open = null
  })
  const order: number[] = []
  let start = 0, pass = 1
  for (let i = 0; i < marks.length;) {
    const { forward, times } = marks[i], house = houses[i]
    // Hinter dem letzten Haus beginnt etwas Neues.
    if ((forward || (i > 0 && houses[i - 1] && !house)) && i !== start) [start, pass] = [i, 1]
    // Ein Haus für einen anderen Durchgang wird übersprungen.
    if (house && !house.numbers.includes(pass)) {
      i++
      continue
    }
    order.push(i)
    if (order.length > MAX_PLAYED_BARS) throw new MusicXmlError("too_many_repeats", { limit: MAX_PLAYED_BARS })
    // Ein einzelnes Haus gilt nur für die ersten Durchgänge, danach geht es dahinter weiter.
    const wanted = house ? house.group.most + (house.group.count === 1 ? 1 : 0) : times
    if (times > 0 && pass < wanted) {
      pass++
      i = start
      continue
    }
    if (times > 0 && !house) [start, pass] = [i + 1, 1]
    i++
  }
  const played = new Set(order), unclear = marks.length - played.size
  return unclear > 0 ? { order: marks.map((_, i) => i), unclear } : { order, unclear }
}
