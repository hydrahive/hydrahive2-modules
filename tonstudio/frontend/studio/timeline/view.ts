// Ausschnitt der Zeitachse: Zoom und waagerechte Verschiebung. Reine Funktionen, alle Pixel sind CSS-Pixel.

export interface View {
  /** Pixel je Tick */
  scale: number
  /** Verschiebung nach rechts in Pixeln */
  scroll: number
  /** Sichtbare Breite */
  width: number
}

/** Eine Viertelnote höchstens 480 Pixel breit */
const MAX_SCALE = 1
/** Breiter wird die Rollfläche nie, darüber runden oder kappen Browser Längenangaben. */
export const MAX_CONTENT = 8_000_000
/** Hinter 90 % der Breite blättert das Mitlaufen weiter, danach steht der Abspielstrich bei 10 %. */
const PAGE_AT = 0.9
const PAGE_TO = 0.1

export const tickToX = (view: View, tick: number): number => tick * view.scale - view.scroll
export const xToTick = (view: View, x: number): number => Math.max(0, (x + view.scroll) / view.scale)
export const contentWidth = (view: View, end: number): number => Math.max(view.width, end * view.scale)

/** Zoom, bei dem der ganze Song genau in die Breite passt. Weiter hinaus geht es nicht. */
export const fitScale = (width: number, end: number): number => Math.min(MAX_SCALE, Math.max(1, width) / Math.max(1, end))

export function clampView(view: View, end: number): View {
  const fit = fitScale(view.width, end)
  const scale = Math.min(Math.max(view.scale, fit), Math.max(fit, Math.min(MAX_SCALE, MAX_CONTENT / Math.max(1, end))))
  const scroll = Math.min(Math.max(0, view.scroll), Math.max(0, end * scale - view.width))
  return { scale, scroll, width: view.width }
}

export const fitView = (view: View, end: number): View => clampView({ ...view, scale: 0, scroll: 0 }, end)

/** Vergrößert um `factor`, die Songstelle unter `x` bleibt dort stehen. */
export function zoomAt(view: View, factor: number, x: number, end: number): View {
  const { scale } = clampView({ ...view, scale: view.scale * factor }, end)
  return clampView({ ...view, scale, scroll: ((x + view.scroll) / view.scale) * scale - x }, end)
}

/** Mitlaufen: blättert, sobald `tick` den Ausschnitt verlässt. Sonst kommt derselbe Ausschnitt zurück. */
export function followView(view: View, tick: number, end: number): View {
  const x = tickToX(view, tick)
  if (x >= 0 && x <= view.width * PAGE_AT) return view
  const next = clampView({ ...view, scroll: tick * view.scale - view.width * PAGE_TO }, end)
  return next.scroll === view.scroll ? view : next
}
