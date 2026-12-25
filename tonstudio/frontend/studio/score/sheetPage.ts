// Was Zeichner, Strich und Bearbeitung über ein Blatt wissen. Nur Typen.
import type { ScoreBar } from "../../score/bars"
import type { PageLayout } from "../../score/layout"
import type { PageRange } from "../../score/pages"
import type { StaffInfo } from "../../score/staves"
import type { PageHeads, PlacedHead } from "./pageHeads"
import type { Written } from "./sheetWrite"

export interface Drawn {
  /** Alles, wovon das Bild abhängt */
  stamp: string
  el: HTMLElement
  range: PageRange
  /** Die Takte, nach denen es gezeichnet ist */
  bars: readonly ScoreBar[]
  /** Die Systeme, die darauf stehen. Der Stand des Songs kann schon weiter sein als das Bild. */
  staves: readonly StaffInfo[]
  /** `null`: Die Bibliothek konnte es nicht zeichnen. */
  layout: PageLayout | null
  heads: PageHeads | null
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
export interface Reports {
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
/** Getroffener Kopf und die Songstelle, an der er beginnt */
export interface HeadHit {
  head: PlacedHead
  tick: number
}
/** Texte aus der Oberfläche */
export interface HandTexts {
  name(pitch: number, drums: boolean): string
  /** Nach einer Änderung: was jetzt ausgewählt ist, `tick`: wo im Song */
  changed(tick: number): void
  refused(why: Written): void
  cancelled(): void
}
