/** Passt das Canvas an Größe und Bildschirmauflösung an. Neu angelegt wird es nur, wenn sich etwas geändert hat. */
export function surface(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D | null {
  const ratio = Math.min(3, window.devicePixelRatio || 1)
  const w = Math.max(1, Math.round(width * ratio))
  const h = Math.max(1, Math.round(height * ratio))
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
  }
  const ctx = canvas.getContext("2d")
  ctx?.setTransform(w / width, 0, 0, h / height, 0, 0)
  return ctx
}
