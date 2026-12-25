// Druckansicht: zeichnet die Partitur unabhängig vom Fenster neu, Block für Block, und verteilt ihre Zeilen auf Seiten. Sie liegt
// unsichtbar neben dem Studio, erst beim Drucken tauscht ein Stil beide aus. Ohne React.
import { blockEnd, FOOT, GAP, HEAD, MARGIN, paginate, roomOf, tighten, type Paper } from "../../score/printPages"
import type { SongScore } from "../../score/songScore"
import type { DrawPage } from "./osmd"

export interface PrintText {
  title: string
  /** Spur oder „Ganze Partitur“ */
  subtitle: string
  /** Hinweis statt Noten, wenn die Bibliothek an Takten scheitert, gezählt ab 1 */
  broken: (from: number, to: number) => string
}
/** Eine Zeile der Partitur als eigenes Bild (Pixel) */
interface Strip {
  svg: SVGSVGElement
  width: number
  height: number
}

/** Größe der Noten: Eine Spur darf größer sein, sieben Millimeter für fünf Linien sind üblich. */
const ZOOM = { single: 0.65, full: 0.5 }
const LEAST_ZOOM = 0.2
const pause = () => new Promise<void>((resolve) => setTimeout(resolve))

/** Solange die Seiten noch entstehen, druckt Strg+P die Seite des Studios wie sonst. */
const HIDDEN = "[data-score-print]{position:fixed;left:-20000px;top:0;visibility:hidden;pointer-events:none}"
const DRAWING = `${HIDDEN}@media print{[data-score-print]{display:none}}`
const styleOf = ({ width, height }: Paper): string => `
@media screen{${HIDDEN}[data-print-page]{display:none}}
@media print{@page{size:${width}mm ${height}mm;margin:0}
html,body{height:auto!important;min-height:0!important;overflow:visible!important;background:#fff!important;margin:0!important;padding:0!important}
body>*:not([data-score-print]),[data-print-stage]{display:none!important}}
[data-print-page]{box-sizing:border-box;position:relative;width:${width}mm;height:calc(${height}mm - 1px);padding:${MARGIN}mm;overflow:hidden;background:#fff;color:#000;font-family:Georgia,"Times New Roman",serif;break-after:page;break-inside:avoid}
[data-print-page]:last-child{break-after:auto}
[data-print-page] svg{display:block;margin:0 auto ${GAP}px}
[data-print-head]{height:${HEAD}mm;text-align:center;overflow:hidden}
[data-print-head] h1{margin:0;font-size:22px;font-weight:700;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[data-print-head] p{margin:2px 0 0;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[data-print-foot]{position:absolute;left:0;right:0;bottom:${MARGIN - FOOT / 2}mm;text-align:center;font-size:11px}`

const make = (mark: string, parent: HTMLElement, name = "div"): HTMLElement => {
  const el = document.createElement(name)
  if (mark) el.setAttribute(mark, "")
  parent.append(el)
  return el
}

/** Eine Zeile mit einem Hinweis statt Noten */
function noteStrip(text: string, width: number): Strip {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), line = document.createElementNS(svg.namespaceURI!, "text"), height = 40
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`)
  Object.entries({ x: width / 2, y: 25, "text-anchor": "middle", "font-size": 13 }).forEach(([name, value]) => line.setAttribute(name, `${value}`))
  line.textContent = text
  svg.append(line)
  return { svg: svg as SVGSVGElement, width, height }
}

/** Zerlegt ein gezeichnetes Blatt in seine Zeilen. Jedes Bildteil kommt zu der Zeile, in der seine Mitte liegt, so wird nichts zerschnitten. */
function stripsOf(svg: SVGSVGElement, lines: readonly { top: number; bottom: number }[], count: number): Strip[] {
  const { left, top, width } = svg.getBoundingClientRect(), { baseVal } = svg.viewBox, scale = baseVal && baseVal.width > 0 ? baseVal.width / width : 1
  const parts = [...svg.children].map((el) => ({ el, box: el.getBoundingClientRect() })).filter(({ box }) => box.width > 0 || box.height > 0)
  const groups = lines.map((line) => ({ from: line.top, to: line.bottom, right: 0, els: [] as Element[] }))
  for (const { el, box } of parts) {
    const middle = (box.top + box.bottom) / 2 - top, off = (g: { top: number; bottom: number }) => Math.max(g.top - middle, middle - g.bottom, 0)
    const group = groups[lines.reduce((best, line, i) => (off(line) < off(lines[best]) ? i : best), 0)]
    group.els.push(el)
    group.from = Math.min(group.from, box.top - top)
    group.to = Math.max(group.to, box.bottom - top)
    group.right = Math.max(group.right, box.right - left)
  }
  return groups.slice(0, count).map(({ from, to, right, els }) => {
    const strip = svg.cloneNode(false) as SVGSVGElement, y = from - 1, height = to - from + 2, wide = Math.max(width, right + 1)
    strip.removeAttribute("id")
    strip.removeAttribute("style")
    strip.setAttribute("viewBox", `0 ${y * scale} ${wide * scale} ${height * scale}`)
    strip.append(...els)
    return { svg: strip, width: wide, height }
  })
}

export class PrintJob {
  private readonly score: SongScore
  private readonly draw: DrawPage
  private readonly paper: Paper
  private readonly text: PrintText
  private readonly root: HTMLElement
  private readonly stage: HTMLElement
  private readonly style: HTMLElement
  private stopped = false
  /** Ob zwei Zeilen auf eine Seite passen, entscheidet sich am ersten Block. */
  private tightened = false
  pages = 0

  constructor(score: SongScore, draw: DrawPage, paper: Paper, text: PrintText) {
    this.score = score
    this.draw = draw
    this.paper = paper
    this.text = text
    this.root = make("data-score-print", document.body)
    this.root.setAttribute("aria-hidden", "true")
    this.style = make("", this.root, "style")
    this.style.textContent = DRAWING
    this.stage = make("data-print-stage", this.root)
  }

  /** Räumt alles weg, auch mitten im Zeichnen. */
  stop(): void {
    this.stopped = true
    this.root.remove()
  }

  /** `false`: abgebrochen. `progress`: 0 bis 1 */
  async prepare(progress: (share: number) => void): Promise<boolean> {
    const room = roomOf(this.paper)
    let made: Strip[] | number | null = this.score.staves.length > 2 ? ZOOM.full : ZOOM.single
    // Eine Zahl heißt: noch einmal in dieser Größe.
    while (typeof made === "number") made = await this.strips(made, room, progress)
    if (!made) return false
    this.lay(made, room)
    return true
  }

  private async strips(zoom: number, { width, rest }: { width: number; rest: number }, progress: (share: number) => void): Promise<Strip[] | number | null> {
    const { weights } = this.score, end = weights.length, out: Strip[] = []
    this.stage.style.width = `${width}px`
    for (let from = 0, grow = 1; from < end;) {
      progress(from / end)
      await pause()
      if (this.stopped) return null
      const to = blockEnd(weights, from, grow), last = to === end, into = document.createElement("div")
      this.stage.replaceChildren(into)
      const page = await this.draw(into, this.score.write(from, to), { zoom, first: from === 0, last, title: false }).catch(() => null)
      if (this.stopped) return null
      if (!page || page.lines.length === 0) {
        // Wie im Fenster: Der Rest der Partitur kommt trotzdem aufs Papier.
        out.push(noteStrip(this.text.broken(from + 1, to), width))
        from = to
        grow = 1
        continue
      }
      const { lines, bars } = page
      if (!last && lines.length === 1 && grow < 8) {
        grow *= 2
        continue
      }
      // Die letzte Zeile ist nur zufällig zu Ende: Mit ihr beginnt der nächste Block, sonst stünden dort zu wenige Takte.
      const count = last || lines.length === 1 ? lines.length : lines.length - 1
      const made = stripsOf(into.querySelector("svg")!, lines, count)
      const highest = Math.max(...made.map((s) => s.height)), factor = this.tightened ? 1 : tighten(highest, rest)
      // Passt eine Zeile nicht auf die Seite, werden alle Noten kleiner, nicht nur diese.
      if (highest > rest && zoom * 0.8 > LEAST_ZOOM) return zoom * 0.8
      this.tightened = true
      if (factor < 1) return zoom * factor
      out.push(...made)
      from = count === lines.length ? to : from + bars.findIndex((b) => b.line === count)
      grow = 1
    }
    this.stage.replaceChildren()
    return out
  }

  private lay(strips: readonly Strip[], { width, first, rest }: { width: number; first: number; rest: number }): void {
    // Die höchste Zeile muss auch unter den Titel passen: Notfalls schrumpft sie allein.
    const sized = strips.map((s, i) => ({ ...s, shrink: Math.min(1, width / s.width, (i === 0 ? first : rest) / s.height) }))
    const pages = paginate(sized.map((s) => s.height * s.shrink), first, rest)
    pages.forEach((own, n) => {
      const page = make("data-print-page", this.root)
      if (n === 0) {
        const head = make("data-print-head", page)
        make("", head, "h1").textContent = this.text.title
        make("", head, "p").textContent = this.text.subtitle
      }
      for (const i of own) {
        const { svg, width: wide, height, shrink } = sized[i]
        svg.setAttribute("width", `${wide * shrink}`)
        svg.setAttribute("height", `${height * shrink}`)
        page.append(svg)
      }
      make("data-print-foot", page).textContent = `${n + 1} / ${pages.length}`
    })
    this.style.textContent = styleOf(this.paper)
    this.pages = pages.length
  }
}
