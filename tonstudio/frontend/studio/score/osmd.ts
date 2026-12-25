// Lädt OpenSheetMusicDisplay einmal, beim ersten Öffnen des Reiters. Die Bibliothek ist kein ES-Modul, darum kommt sie über ein
// Skript von der eigenen Seite und legt ihren Namen an `window` ab. Hier stehen nur die Typen, die das Studio benutzt.
import { osmdUrl } from "../../workletUrl"

interface EngravingRules {
  PageTopMargin: number
  PageBottomMargin: number
  PageLeftMargin: number
  PageRightMargin: number
}
interface Display {
  EngravingRules: EngravingRules
  zoom: number
  load(xml: string): Promise<unknown>
  render(): void
}
interface Library {
  OpenSheetMusicDisplay: new (container: HTMLElement, options: Record<string, unknown>) => Display
}
declare global {
  interface Window {
    opensheetmusicdisplay?: Library
  }
}

export interface PageLook {
  zoom: number
  /** Auf dem ersten Blatt stehen Titel und Spurnamen, nur das letzte darf eine kurze letzte Zeile haben. */
  first: boolean
  last: boolean
}
/** Zeichnet ein Blatt in ein Element, das schon im Dokument steht: Die Breite kommt von dort. */
export type DrawPage = (into: HTMLElement, xml: string, look: PageLook) => Promise<void>

let loading: Promise<DrawPage> | null = null
/** Scheitert es, lädt der nächste Aufruf neu. */
export function loadOsmd(): Promise<DrawPage> {
  return loading ??= inject().then(drawWith).catch((error: unknown) => {
    loading = null
    throw error
  })
}

function inject(): Promise<Library> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script")
    script.src = osmdUrl
    script.onload = () => (window.opensheetmusicdisplay ? resolve(window.opensheetmusicdisplay) : reject(new Error("osmd: empty")))
    script.onerror = () => {
      script.remove()
      reject(new Error("osmd: not loaded"))
    }
    document.head.append(script)
  })
}

const drawWith = ({ OpenSheetMusicDisplay }: Library): DrawPage => async (into, xml, { zoom, first, last }) => {
  const display = new OpenSheetMusicDisplay(into, {
    backend: "svg", autoResize: false, autoBeam: true, disableCursor: true, stretchLastSystemLine: !last,
    drawTitle: first, drawSubtitle: false, drawComposer: false, drawLyricist: false, drawPartNames: first, drawPartAbbreviations: false,
  })
  const rules = display.EngravingRules
  rules.PageLeftMargin = rules.PageRightMargin = 3
  rules.PageTopMargin = first ? 3 : 1
  rules.PageBottomMargin = last ? 5 : 1
  await display.load(xml)
  display.zoom = zoom
  display.render()
}
