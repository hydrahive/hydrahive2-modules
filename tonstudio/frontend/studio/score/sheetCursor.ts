// Strich auf dem Notenblatt: zeigt die Songstelle und blättert Zeile für Zeile mit. Zeichnet je Bild direkt am Element und misst dabei
// nichts. Ohne React.
import type { SheetView } from "./sheetView"

/** So weit ragt der Strich über das System hinaus (Pixel) */
const OVER = 8

interface CursorParts {
  scroller: HTMLElement
  /** Das Papier. Der Strich liegt daneben im selben Rollbereich. */
  host: HTMLElement
  cursor: HTMLElement
}

export class SheetCursor {
  private readonly parts: CursorParts
  private readonly view: SheetView
  private readonly position: () => number
  private readonly onPaused: (paused: boolean) => void
  private playing = false
  /** Angehalten, weil jemand selbst gerollt hat */
  private paused = false
  /** Zeile, zu der zuletzt geblättert wurde. Leer: beim nächsten Bild neu */
  private line = ""
  /** Im Stillstand: Die Stelle soll ins Bild, sobald ihr Blatt da ist. */
  private wanted = true
  private held = false
  private frame = 0
  private origin = { x: 0, y: 0 }

  constructor(parts: CursorParts, view: SheetView, position: () => number, onPaused: (paused: boolean) => void) {
    this.parts = parts
    this.view = view
    this.position = position
    this.onPaused = onPaused
  }

  /** Die Wiedergabe blättert gerade selbst. */
  get following(): boolean {
    return this.playing && !this.paused
  }

  setPlaying(playing: boolean): void {
    if (playing === this.playing) return
    this.playing = playing
    cancelAnimationFrame(this.frame)
    if (playing) {
      this.resume()
      const run = () => {
        this.frame = requestAnimationFrame(run)
        this.place()
      }
      run()
    } else {
      this.setPaused(false)
      this.place()
    }
  }

  /** Die Songstelle ist gesprungen. */
  jumped(): void {
    if (!this.playing) this.wanted = true
    this.place()
  }

  /** Ein Blatt ist dazugekommen oder verrutscht. */
  moved(fresh: boolean): void {
    const { offsetLeft, offsetTop } = this.parts.host
    this.origin = { x: offsetLeft, y: offsetTop }
    this.line = ""
    if (fresh) this.wanted = true
    this.place()
  }

  /** Eine Note hängt an der Maus: Bis sie fällt, bleibt das Blatt stehen. */
  hold(held: boolean): void {
    this.held = held
    this.line = ""
  }

  /** Jemand rollt selbst. Im Stillstand gibt es nichts anzuhalten. */
  scrolled(): void {
    if (this.held) return
    this.wanted = false
    if (this.playing) this.setPaused(true)
  }

  resume(): void {
    this.line = ""
    this.setPaused(false)
  }

  stop(): void {
    cancelAnimationFrame(this.frame)
    this.parts.cursor.style.visibility = "hidden"
  }

  private setPaused(paused: boolean): void {
    if (paused === this.paused) return
    this.paused = paused
    this.onPaused(paused)
  }

  private place(): void {
    const { cursor } = this.parts, spot = this.view.locate(this.position())
    cursor.style.visibility = spot ? "visible" : "hidden"
    if (!spot) return
    const top = this.origin.y + spot.top - OVER, height = `${(spot.bottom - spot.top + 2 * OVER).toFixed(1)}px`
    if (cursor.style.height !== height) cursor.style.height = height
    cursor.style.transform = `translate(${(this.origin.x + spot.x).toFixed(2)}px,${top.toFixed(1)}px)`
    if (this.playing ? !this.paused && !this.held && spot.line !== this.line : this.wanted) this.turnTo(this.origin.y + spot.above, top + spot.bottom - spot.top + 2 * OVER)
    this.line = spot.line
    this.wanted = false
  }

  /** Nur hier wird gemessen: einmal je Zeile, nicht je Bild. */
  private turnTo(above: number, bottom: number): void {
    const { scroller } = this.parts, { scrollTop, clientHeight } = scroller
    // Im Stillstand bleibt stehen, was ohnehin ganz zu sehen ist.
    if (!this.playing && above >= scrollTop && bottom <= scrollTop + clientHeight) return
    const calm = Math.abs(above - scrollTop) > 2 * clientHeight || matchMedia("(prefers-reduced-motion: reduce)").matches
    scroller.scrollTo({ top: above, behavior: calm ? "instant" : "smooth" })
  }
}
