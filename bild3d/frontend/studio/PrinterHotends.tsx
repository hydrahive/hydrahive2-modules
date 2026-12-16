import { useTranslation } from "react-i18next"
import type { PrinterHotend } from "./types"

/** Flow-Kürzel wie am Display: S Standard, HF High Flow, TPU. */
export function flowShort(flow: string): string {
  return flow === "Standard" ? "S" : flow === "High Flow" ? "HF" : flow === "TPU" ? "TPU" : flow
}

/** Hotend-Regal (D5): eine Reihe Kacheln je Platz – Nummer, Farbfleck oder „leer“, Flow-Kürzel, Quelle (AMS-Slot). */
export function PrinterHotends({ hotends }: { hotends: PrinterHotend[] }) {
  const { t } = useTranslation("bild3d")
  return (
    <div className="space-y-1 pt-1">
      <div className="text-[11px] text-[#9aa7bc]">{t("studio.printer_hotends")}</div>
      <ul className="grid grid-cols-9 gap-1" data-hotends>
        {hotends.map((h) => {
          const tip = [h.type, h.flow, typeof h.wear === "number" ? t("studio.printer_hotend_wear", { wear: h.wear }) : null]
            .filter(Boolean).join(" · ")
          return (
            <li key={h.nozzle} data-nozzle={h.nozzle} data-loaded={h.loaded || undefined} title={tip}
              className="flex flex-col items-center gap-0.5 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] px-0.5 py-1 text-[10px]">
              <span className="text-[11px] font-semibold text-[#e8eef8]">{h.nozzle}</span>
              {h.loaded && h.color
                ? <span className="inline-block h-3 w-3 rounded-full border border-[#e8eef8]/30" style={{ background: h.color }} />
                : <span className="text-[#7f8ba0]">{t("studio.printer_hotend_empty")}</span>}
              <span className="text-[#9aa7bc]">{flowShort(h.flow)}</span>
              {h.source_slot !== null && (
                <span className="text-[#7f8ba0]" title={t("studio.printer_hotend_source", { slot: h.source_slot + 1 })}>
                  {`S${h.source_slot + 1}`}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
