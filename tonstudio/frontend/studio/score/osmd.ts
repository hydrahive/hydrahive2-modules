// Lädt OpenSheetMusicDisplay einmal, beim ersten Öffnen des Reiters. Die Bibliothek ist kein ES-Modul, darum kommt sie über ein
// Skript von der eigenen Seite und legt ihren Namen an `window` ab. Hier stehen nur die Typen, die das Studio benutzt.
import { PPQ } from "../../core/time"
import { headIds, type HeadSpot } from "../../score/heads"
import { tidyStops, type PageLayout } from "../../score/layout"
import { osmdUrl } from "../../workletUrl"

interface EngravingRules {
  PageTopMargin: number
  PageBottomMargin: number
  PageLeftMargin: number
  PageRightMargin: number
}
interface Box {
  AbsolutePosition: { x: number; y: number }
  Size: { width: number }
}
interface StaffLine {
  PositionAndShape: Box
  StaffHeight: number
}
interface GraphicalNote {
  PositionAndShape: Box
  /** Platz im Akkord, danach ordnet die Bibliothek auch die gezeichneten Köpfe */
  vfnoteIndex: number
  getNoteheadSVGs(): Element[]
  sourceNote: {
    IsWholeMeasureRest: boolean
    isRest(): boolean
    /** Eine Oktave unter der MIDI-Tonhöhe. Beim Schlagzeug zählt der Platz auf den Linien. */
    halfTone: number
    ParentVoiceEntry: { ParentVoice: { VoiceId: number } }
  }
}
interface Measure {
  PositionAndShape: Box
  /** Platz für Schlüssel und Vorzeichen vor der ersten Note */
  beginInstructionsWidth: number
  ParentMusicSystem: { StaffLines: StaffLine[] }
  staffEntries: {
    PositionAndShape: Box
    /** Anteil einer ganzen Note ab Taktanfang */
    relInMeasureTimestamp: { RealValue: number }
    graphicalVoiceEntries: { notes: GraphicalNote[] }[]
  }[]
}
interface Display {
  /** Takte des Blatts, je Takt ein Eintrag für jedes System */
  GraphicSheet: { MeasureList: (Measure | undefined)[][] }
  EngravingRules: EngravingRules
  Zoom: number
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
  /** Auf dem ersten Blatt stehen die Spurnamen und, wenn Platz ist, der Titel, nur das letzte darf eine kurze letzte Zeile haben. */
  first: boolean
  last: boolean
  title: boolean
}
/** Ein gezeichneter Kopf. `el` bekommt Farbe, wenn die Note ausgewählt ist. */
export interface PaperHead extends HeadSpot {
  el: Element | undefined
}
export interface PaperPage extends PageLayout {
  heads: PaperHead[]
}
/** Zeichnet ein Blatt in ein Element, das schon im Dokument steht: Die Breite kommt von dort. Ergibt, wo die Takte und Noten stehen. */
export type DrawPage = (into: HTMLElement, xml: string, look: PageLook) => Promise<PaperPage>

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

const drawWith = ({ OpenSheetMusicDisplay }: Library): DrawPage => async (into, xml, { zoom, first, last, title }) => {
  const display = new OpenSheetMusicDisplay(into, {
    backend: "svg", autoResize: false, autoBeam: true, disableCursor: true, stretchLastSystemLine: !last,
    drawTitle: first && title, drawSubtitle: false, drawComposer: false, drawLyricist: false, drawPartNames: first, drawPartAbbreviations: false,
    // Jeder Pausentakt behält seinen Platz, sonst fände der Strich ihn nicht.
    autoGenerateMultipleRestMeasuresFromRestMeasures: false,
  })
  const rules = display.EngravingRules
  rules.PageLeftMargin = rules.PageRightMargin = 3
  rules.PageTopMargin = title ? 3 : 1
  rules.PageBottomMargin = last ? 5 : 1
  await display.load(xml)
  display.Zoom = zoom
  display.render()
  const { MeasureList } = display.GraphicSheet, scale = UNIT * zoom
  return { ...layoutOf(MeasureList, scale), heads: headsOf(MeasureList, scale) }
}

/** Pixel je Maßeinheit der Bibliothek (Abstand zweier Notenlinien) bei 100 % */
const UNIT = 10

function layoutOf(list: readonly (Measure | undefined)[][], scale: number): PageLayout {
  const systems = new Map<Measure["ParentMusicSystem"], number>(), layout: PageLayout = { lines: [], bars: [] }
  for (const staves of list) {
    const measures = staves.filter((m) => m !== undefined), [top] = measures, system = top.ParentMusicSystem
    let line = systems.get(system)
    if (line === undefined) {
      const first = system.StaffLines[0], last = system.StaffLines[system.StaffLines.length - 1]
      line = layout.lines.push({ top: first.PositionAndShape.AbsolutePosition.y * scale, bottom: (last.PositionAndShape.AbsolutePosition.y + last.StaffHeight) * scale, staves: system.StaffLines.map((s) => ({ top: s.PositionAndShape.AbsolutePosition.y * scale, gap: scale })) }) - 1
      systems.set(system, line)
    }
    const { AbsolutePosition: { x }, Size: { width } } = top.PositionAndShape
    // Eine Pause über den ganzen Takt steht in seiner Mitte, sie ist kein Anschlag.
    const entries = measures.flatMap((m) => m.staffEntries).filter((e) => !e.graphicalVoiceEntries.every((v) => v.notes[0]?.sourceNote.IsWholeMeasureRest))
    const stops = entries.map((e) => ({ at: Math.round(e.relInMeasureTimestamp.RealValue * PPQ * 4), x: e.PositionAndShape.AbsolutePosition.x * scale }))
    const start = (x + Math.max(...measures.map((m) => m.beginInstructionsWidth)) + 1) * scale, right = (x + width) * scale
    layout.bars.push({ line, left: x * scale, right, stops: tidyStops(stops, start, right) })
  }
  return layout
}

const HALF_TONES = 12
/** Liest die Köpfe in derselben Reihenfolge und mit denselben Kennungen aus, wie score/heads.ts sie rechnet. */
function headsOf(list: readonly (Measure | undefined)[][], scale: number): PaperHead[] {
  const out: PaperHead[] = [], idOf = headIds()
  list.forEach((staves, bar) => staves.forEach((measure, row) => {
    for (const { relInMeasureTimestamp, graphicalVoiceEntries } of measure?.staffEntries ?? []) {
      const at = Math.round(relInMeasureTimestamp.RealValue * PPQ * 4)
      for (const { notes } of graphicalVoiceEntries) {
        for (const note of notes) {
          const { sourceNote, PositionAndShape: { AbsolutePosition: { x, y } } } = note
          if (sourceNote.isRest()) continue
          const id = idOf(bar, row, sourceNote.ParentVoiceEntry.ParentVoice.VoiceId, at, sourceNote.halfTone + HALF_TONES)
          out.push({ id, x: x * scale, y: y * scale, el: note.getNoteheadSVGs()[note.vfnoteIndex] })
        }
      }
    }
  }))
  return out
}
