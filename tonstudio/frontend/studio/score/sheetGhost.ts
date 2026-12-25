// Vorschau auf dem Blatt: Notenköpfe mit Hilfslinien und Namen, über dem Papier gezeichnet. Die Bibliothek bleibt dabei unberührt.
import type { GhostHead } from "./sheetPoints"

const SVG = "http://www.w3.org/2000/svg"
const make = (name: string, values: Record<string, string | number>): SVGElement => {
  const el = document.createElementNS(SVG, name)
  for (const [k, v] of Object.entries(values)) el.setAttribute(k, `${v}`)
  return el
}
const COLORS = { move: "#c2410c", pen: "#0369a1" }

/** Steht die Maus neben dem sichtbaren Teil des Blatts? Dort meint sie keine Tonhöhe. */
export function isOff(host: HTMLElement, { clientX, clientY }: { clientX: number; clientY: number }): boolean {
  const { left, right, top, bottom } = (host.parentElement ?? host).getBoundingClientRect()
  return clientX < left || clientX > right || clientY < top || clientY > bottom
}

/** `label` steht am ersten Kopf. `pen`: blass, hier entstünde eine Note */
export function drawGhost(layer: SVGElement, host: HTMLElement, heads: readonly GhostHead[], label: string, kind: "move" | "pen"): void {
  const color = COLORS[kind], out: SVGElement[] = []
  for (const { x, y, gap, ledgers } of heads) {
    for (const at of ledgers) out.push(make("line", { x1: x - gap, x2: x + gap, y1: at, y2: at, stroke: color, "stroke-width": 1.2 }))
    out.push(make("ellipse", { cx: x, cy: y, rx: gap * 0.62, ry: gap * 0.46, transform: `rotate(-20 ${x} ${y})`, fill: color, "data-ghost-head": "" }))
  }
  const [first] = heads
  if (first) {
    const text = make("text", { x: first.x + first.gap * 1.2, y: first.y - first.gap * 0.8, fill: color, stroke: "#fff", "stroke-width": 4, "paint-order": "stroke", "font-size": 13, "font-weight": 700, "data-ghost-name": "" })
    text.textContent = label
    out.push(text)
  }
  layer.style.transform = `translate(${host.offsetLeft}px,${host.offsetTop}px)`
  layer.style.opacity = kind === "pen" ? "0.6" : "1"
  layer.replaceChildren(...out)
}
