import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"
import { useSectionMenu } from "../sectionMenuStore"
import type { TimelineController } from "./controller"
import { RULER_HEIGHT, SECTION_HEIGHT } from "./layout"

/**
 * Mausfläche über den gezeichneten Abschnitten: Ränder ziehen, Klick öffnet das Menü. Für Tasten und Vorleser gibt es
 * dieselben Befehle in der Ablauf-Liste.
 */
export function SectionBar({ controller }: { controller: TimelineController }) {
  const { t } = useTranslation("tonstudio")
  const { sections } = controller
  useEffect(() => controller.setKindName((kind) => t(`kind_${kind}`)), [controller, t])
  /** Es wurde gezogen, der Klick danach zählt nicht. */
  const dragged = useRef(false)
  const at = (e: MouseEvent) => e.clientX - e.currentTarget.getBoundingClientRect().left
  const open = (e: MouseEvent) => {
    const id = sections.hit(at(e))?.section.id
    if (id) useSectionMenu.setState({ menu: { id, place: { x: e.clientX, y: e.clientY + 8 } } })
  }
  const point = (e: PointerEvent<HTMLElement>) => {
    if (e.buttons === 0) {
      const zone = sections.hit(at(e))?.zone
      e.currentTarget.style.cursor = !zone ? "" : zone === "body" ? "pointer" : "ew-resize"
    }
    sections.move(at(e), e.altKey)
    if (sections.active) dragged.current = true
  }
  return (
    <div
      data-sections title={t("section_bar_hint")} className="absolute inset-x-0 touch-none" style={{ top: RULER_HEIGHT, height: SECTION_HEIGHT }}
      onPointerDown={(e) => {
        dragged.current = false
        if (e.button === 0 && sections.down(at(e))) e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={point} onPointerUp={() => sections.up()} onPointerCancel={() => sections.cancel()}
      onClick={(e) => { if (!dragged.current) open(e) }}
      onContextMenu={(e) => { e.preventDefault(); open(e) }}
    />
  )
}
