// Zeichnet das Notenblatt Blatt für Blatt, dazwischen kommt die Seite an die Reihe. Die alte Ansicht bleibt stehen, bis das neue Blatt
// fertig ist, und ein Blatt, an dem sich nichts geändert hat, bleibt ganz. Ohne React.
import { pageBars, pageRanges, type PageRange } from "../../score/pages"
import type { SongScore } from "../../score/songScore"
import type { DrawPage } from "./osmd"

interface Drawn {
  /** Alles, wovon das Bild abhängt */
  stamp: string
  el: HTMLElement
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
}

const pause = () => new Promise<void>((resolve) => setTimeout(resolve))

export class SheetView {
  private readonly parts: SheetParts
  private readonly draw: DrawPage
  private readonly reports: Reports
  private drawn: (Drawn | undefined)[] = []
  /** Spur oder Partitur, die gerade zu sehen ist */
  private scope = ""
  private size = 0
  /** Zählt Aufträge: Ein neuer bricht den laufenden ab. */
  private turn = 0

  constructor(parts: SheetParts, draw: DrawPage, reports: Reports) {
    this.parts = parts
    this.draw = draw
    this.reports = reports
  }

  stop(): void {
    this.turn++
    this.parts.host.replaceChildren()
    this.parts.stage.replaceChildren()
  }

  async show(scope: string, score: SongScore, zoom: number, width: number): Promise<void> {
    const mine = ++this.turn, same = scope === this.scope
    const size = pageBars(score.weights, same ? this.size : undefined), fresh = !same || size !== this.size
    const pages = pageRanges(score.bars.length, size).map((range, i, all) => {
      const xml = score.write(range.from, range.to), look = { zoom, first: i === 0, last: i === all.length - 1 }
      return { range, xml, look, stamp: `${width} ${zoom} ${look.last} ${xml}` }
    })
    const near = fresh ? 0 : this.topPage()
    // Zuerst, was gerade zu sehen ist
    const todo = pages.map((_, i) => i).filter((i) => fresh || this.drawn[i]?.stamp !== pages[i].stamp).sort((a, b) => Math.abs(a - near) - Math.abs(b - near) || a - b)
    for (const [n, i] of todo.entries()) {
      this.reports.busy(n / todo.length)
      await pause()
      if (mine !== this.turn) return
      const { range, xml, look, stamp } = pages[i], el = document.createElement("div")
      el.dataset.page = `${range.from + 1}-${range.to}`
      this.parts.stage.replaceChildren(el)
      try {
        await this.draw(el, xml, { ...look, title: false })
      } catch {
        el.replaceChildren()
        el.textContent = this.reports.broken(range)
        el.className = "p-3 text-center text-sm text-rose-800"
      }
      if (mine !== this.turn) return
      // Mit fester Höhe darf der Browser auslassen, was nicht zu sehen ist.
      el.style.height = `${el.offsetHeight}px`
      el.style.contentVisibility = "auto"
      if (fresh && n === 0) {
        this.parts.host.replaceChildren()
        this.drawn = []
        this.scope = scope
        this.size = size
        this.parts.scroller.scrollTop = 0
      }
      this.keepPlace(() => this.put(i, { stamp, el }))
    }
    for (const old of this.drawn.splice(pages.length)) old?.el.remove()
    this.reports.busy(null)
  }

  private put(i: number, next: Drawn): void {
    const old = this.drawn[i]
    this.drawn[i] = next
    if (old) old.el.replaceWith(next.el)
    else this.parts.host.insertBefore(next.el, this.drawn.slice(i + 1).find((d) => d)?.el ?? null)
  }

  /** Oberstes Blatt, das zu sehen ist */
  private topPage(): number {
    const { scrollTop } = this.parts.scroller
    return Math.max(0, this.drawn.findIndex((d) => d && d.el.offsetTop + d.el.offsetHeight > scrollTop))
  }

  /** Was oben im Bild steht, bleibt dort, auch wenn Blätter darüber höher oder niedriger werden. */
  private keepPlace(change: () => void): void {
    const { scroller } = this.parts, i = this.topPage(), before = this.drawn[i]?.el
    const inside = before && before.offsetHeight > 0 ? (scroller.scrollTop - before.offsetTop) / before.offsetHeight : 0
    change()
    const after = this.drawn[i]?.el
    if (before && after && scroller.scrollTop > 0) scroller.scrollTop = after.offsetTop + inside * after.offsetHeight
  }
}
