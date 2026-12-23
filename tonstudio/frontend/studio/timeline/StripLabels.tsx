import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { STRIPS, toggleStrips, useStrips } from "../strips"
import type { TimelineController } from "./controller"
import { HEAD_HEIGHT, STRIP_HEIGHT } from "./layout"
import { addAtCursor } from "./StripBar"

const button = "rounded-[4px] px-1.5 text-xs text-[#c8f2ff] outline-none hover:bg-[#69d7ff]/15 focus-visible:ring-1 focus-visible:ring-[#69d7ff]"

/** Kopf der Spurliste: Namen der Leisten auf ihrer Höhe, je mit einem Knopf für einen Eintrag an der Abspielstelle */
export function StripLabels({ controller }: { controller: TimelineController }) {
  const { t } = useTranslation("tonstudio")
  const open = useStrips((s) => s.open)
  return (
    <div className="sticky top-0 z-[2] bg-[rgb(var(--hh-s-box,23_32_48))] max-lg:hidden">
      {open && STRIPS.map((kind) => (
        <div key={kind} className="flex items-center justify-end gap-2 pr-2 text-xs text-[#9aa7bc]" style={{ height: STRIP_HEIGHT[kind] }}>
          {kind === "chords" && <button type="button" className={button} onClick={() => useStrips.setState({ detecting: true })}>{t("chords_detect")}</button>}
          <span>{t(`strip_${kind}`)}</span>
          <button type="button" className={button} aria-label={t(`strip_add_${kind}`)} title={t(`strip_add_${kind}`)} onClick={() => addAtCursor(controller, kind)}>+</button>
        </div>
      ))}
      <div aria-hidden style={{ height: HEAD_HEIGHT }} />
    </div>
  )
}

/** Klappt die Leisten ein und aus. */
export function StripToggle() {
  const { t } = useTranslation("tonstudio")
  const open = useStrips((s) => s.open)
  return <CockpitButton className="mr-2 px-2 py-0.5" tone={open ? "primary" : "default"} aria-expanded={open} title={t("strips_hint")} onClick={toggleStrips}>{t("strips")}</CockpitButton>
}
