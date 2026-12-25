// Zeichnet das Notenblatt Blatt für Blatt, dazwischen kommt die Seite an die Reihe. Die alte Ansicht bleibt stehen, bis das neue Blatt
// fertig ist, und ein Blatt, an dem sich nichts geändert hat, bleibt ganz. Weiß zu jedem fertigen Blatt, wo die Noten stehen. Ohne React.
import { barIndex, type ScoreBar } from "../../score/bars"
import { songAt, spotAt, type PageLayout } from "../../score/layout"
import { pageBars, pageRanges, type PageRange } from "../../score/pages"
import type { SongScore } from "../../score/songScore"
import type { DrawPage } from "./osmd"

interface Drawn {
  /** Alles, wovon das Bild abhängt */
  stamp: string
  el: HTMLElement
  range: PageRange
  /** Die Takte, nach denen es gezeichnet ist */
  bars: readonly ScoreBar[]
  /** `null`: Die Bibliothek konnte es nicht zeichnen. */
  layout: PageLayout | null
  height: number
  /** Oberkante auf dem Papier. Nur gerechnet, so muss beim Mitlaufen nichts gemessen werden. */
  top: number
}

export interface SheetParts {
  scroller: HTMLElement
  /** Hier stehen die fertigen Blätter untereinander. */
  host: HTMLElement
  /** Unsichtbar, gleich breit: Hier entsteht das nächste. */
  stage: HTMLElement
}
interface Reports {
  /** 0 bis 1 beim Zeichnen, `null`: fertig */
  busy(share: number | null): void
  /** Text für ein Blatt, das die Bibliothek nicht zeichnen kann */
  broken(range: PageRange): string
  /** Ein Blatt ist neu oder hat seinen Platz geändert. `fresh`: Es ist das erste einer anderen Ansicht. */
  moved(fresh: boolean): void
}
export interface SheetLook {
  zoom: number
  width: number
  title: boolean
}
/** Eine Songstelle auf dem Papier. `line` ist für jede Zeile eine andere, `above`: so weit reicht, was zur Zeile gehört, nach oben. */
export interface PaperSpot {
  line: string
  x: number
  top: number
  bottom: number
  above: number
}

/** Platz über den Notenlinien für Akkorde, Abschnitte und hohe Noten (Pixel bei 100 %) */
const ROOM = 70
/** So nah am Anschlag gilt ein Klick ihm (Pixel) */
const NEAR = 7
const pause = () => new Promise<void>((resolve) => setTimeout(resolve))

export class SheetView {
  private readonly parts: SheetParts
  private readonly draw: DrawPage
  private readonly reports: Reports
  private drawn: (Drawn | undefined)[] = []
  /** Spur oder Partitur, die gerade zu sehen ist */
  private scope = ""
  private size = 0
  private zoom = 1
  /** Zählt Aufträge: Ein neuer bricht den laufenden ab. */
  private turn = 0

  constructor(parts: SheetParts, draw: DrawPage, reports: Reports) {
    this.parts = parts
    this.draw = draw
    this.reports = reports
  }

  stop(): void {
    this.turn++
    this.drawn = []
    this.parts.host.replaceChildren()
    this.parts.stage.replaceChildren()
  }

  /** `tick`: Eine andere Ansicht beginnt mit dem Blatt, auf dem diese Songstelle steht. */
  async show(scope: string, score: SongScore, { zoom, width, title }: SheetLook, tick: number): Promise<void> {
    const mine = ++this.turn, same = scope === this.scope, { bars } = score
    const size = pageBars(score.weights, same ? this.size : undefined), fresh = !same || size !== this.size
    const pages = pageRanges(bars.length, size).map((range, i, all) => {
      const xml = score.write(range.from, range.to), look = { zoom, first: i === 0, last: i === all.length - 1, title: title && i === 0 }
      return { range, xml, look, stamp: `${width} ${zoom} ${look.last} ${look.title} ${xml}` }
    })
    const near = fresh ? Math.floor(barIndex(bars, tick) / size) : this.topPage()
    const isDone = (i: number) => !fresh && this.drawn[i]?.stamp === pages[i].stamp
    // Das Bild kann gleich bleiben, während seine Takte im Song woanders liegen.
    pages.forEach((_, i) => { if (isDone(i)) this.drawn[i]!.bars = bars })
    // Zuerst, was gerade zu sehen ist
    const todo = pages.map((_, i) => i).filter((i) => !isDone(i)).sort((a, b) => Math.abs(a - near) - Math.abs(b - near) || a - b)
    for (const [n, i] of todo.entries()) {
      this.reports.busy(n / todo.length)
      await pause()
      if (mine !== this.turn) return
      const { range, xml, look, stamp } = pages[i], el = document.createElement("div")
      let layout: PageLayout | null = null
      el.dataset.page = `${range.from + 1}-${range.to}`
      this.parts.stage.replaceChildren(el)
      try {
        layout = await this.draw(el, xml, look)
      } catch {
        el.replaceChildren()
        el.textContent = this.reports.broken(range)
        el.className = "p-3 text-center text-sm text-rose-800"
      }
      if (mine !== this.turn) return
      // Mit fester Höhe darf der Browser auslassen, was nicht zu sehen ist.
      const height = el.offsetHeight, first = fresh && n === 0
      el.style.height = `${height}px`
      el.style.contentVisibility = "auto"
      if (first) {
        this.parts.host.replaceChildren()
        this.drawn = []
        this.scope = scope
        this.size = size
        this.parts.scroller.scrollTop = 0
      }
      this.zoom = zoom
      this.keepPlace(() => this.put(i, { stamp, el, range, bars, layout, height, top: 0 }))
      this.reports.moved(first)
    }
    for (const old of this.drawn.splice(pages.length)) old?.el.remove()
    this.reports.busy(null)
    this.reports.moved(false)
  }

  /** `null`: Das Blatt mit dieser Songstelle ist noch nicht gezeichnet, oder die Noten sind zu Ende und nur Audio läuft weiter. */
  locate(tick: number): PaperSpot | null {
    const last = this.drawn.length - 1
    for (const [i, page] of this.drawn.entries()) {
      if (!page || (i < last && tick >= page.bars[page.range.to - 1].end)) continue
      const spot = page.layout && tick >= page.bars[page.range.from].start && tick <= page.bars[page.range.to - 1].end ? spotAt(page.layout, page.bars, page.range.from, tick) : null
      if (!spot) return null
      const { lines } = page.layout!, { top, bottom } = lines[spot.line], before = lines[spot.line - 1]
      return { line: `${i} ${spot.line}`, x: spot.x, top: page.top + top, bottom: page.top + bottom, above: page.top + Math.max(before ? before.bottom + 4 : 0, top - ROOM * this.zoom) }
    }
    return null
  }

  /** Songstelle zu einem Punkt auf dem Papier, `null`: Dort steht nichts. */
  songTick(x: number, y: number): number | null {
    const page = this.drawn.find((d) => d && y < d.top + d.height)
    return page?.layout ? songAt(page.layout, page.bars, page.range.from, x, y - page.top, NEAR) : null
  }

  private put(i: number, next: Drawn): void {
    const old = this.drawn[i]
    this.drawn[i] = next
    if (old) old.el.replaceWith(next.el)
    else this.parts.host.insertBefore(next.el, this.drawn.slice(i + 1).find((d) => d)?.el ?? null)
    let top = 0
    for (const page of this.drawn) {
      if (!page) continue
      page.top = top
      top += page.height
    }
  }

  /** Oberstes Blatt, das zu sehen ist */
  private topPage(): number {
    const { scrollTop } = this.parts.scroller
    return Math.max(0, this.drawn.findIndex((d) => d && d.top + d.height > scrollTop))
  }

  /** Was oben im Bild steht, bleibt dort, auch wenn Blätter darüber dazukommen, höher oder niedriger werden. */
  private keepPlace(change: () => void): void {
    const { scroller } = this.parts, i = this.topPage(), before = this.drawn[i], was = scroller.scrollTop
    const inside = before && before.height > 0 ? (was - before.top) / before.height : 0
    change()
    const after = this.drawn[i], next = after && before ? after.top + inside * after.height : was
    if (Math.abs(next - was) >= 1) scroller.scrollTop = next
  }
}
