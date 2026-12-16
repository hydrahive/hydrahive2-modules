import { useTranslation } from "react-i18next"
import { PrinterHotends } from "./PrinterHotends"
import { fmtMinutes } from "./studioView"
import type { PrinterStatus, PrinterTray } from "./types"
import { Note, Row } from "./ui"

/** Voller Status eines Druckers (P2/P4/D5): Zustand, Phase, Druckauftrag, Temperaturen, Platte, Licht, Fehler/HMS, AMS-Slots, Hotend-Regal. */
export function PrinterDetails({ s }: { s: PrinterStatus }) {
  const { t } = useTranslation("bild3d")
  const temp = (now?: number, target?: number) => `${now ?? "–"}${target ? ` / ${target}` : ""} °C`
  const layers = typeof s.layer_num === "number" ? `${s.layer_num} / ${s.total_layer_num ?? "–"}` : null
  const light = s.lights?.chamber_light
  return (
    <>
      {s.stage && <Row k={t("studio.printer_stage")} v={s.stage} />}
      {s.subtask_name && <Row k={t("studio.printer_job")} v={s.subtask_name} />}
      {typeof s.mc_percent === "number" && <Row k={t("studio.printer_progress")} v={`${s.mc_percent} % · ${fmtMinutes(s.mc_remaining_time)}`} />}
      {layers && <Row k={t("studio.printer_layer")} v={layers} />}
      <Row k={t("studio.printer_nozzle")} v={`${s.nozzle_temper ?? "–"} / ${s.nozzle_target_temper ?? "–"} °C`} />
      <Row k={t("studio.printer_bed")} v={`${s.bed_temper ?? "–"} / ${s.bed_target_temper ?? "–"} °C`} />
      {typeof s.chamber_temper === "number" && <Row k={t("studio.printer_chamber")} v={temp(s.chamber_temper, s.chamber_target_temper)} />}
      {s.plate && <Row k={t("studio.printer_plate")} v={s.plate.name ?? s.plate.id} />}
      {light && <Row k={t("studio.printer_light")} v={light === "on" ? t("studio.printer_light_on") : light === "off" ? t("studio.printer_light_off") : light} />}
      {s.print_error && <Note tone="bad">{`${s.print_error.code}: ${s.print_error.text ?? t("studio.printer_error_unknown")}`}</Note>}
      {(s.hms ?? []).map((h) => (
        <Note key={h.code} tone={h.severity === "fatal" || h.severity === "serious" ? "bad" : "warn"}>
          {`HMS ${h.code}: ${h.text ?? t("studio.printer_error_unknown")}`}
        </Note>
      ))}
      {s.ams && s.ams.length > 0 && <AmsSlots trays={s.ams} />}
      {s.hotends && s.hotends.length > 0 && <PrinterHotends hotends={s.hotends} />}
    </>
  )
}

function AmsSlots({ trays }: { trays: PrinterTray[] }) {
  const { t } = useTranslation("bild3d")
  return (
    <div className="space-y-1 pt-1">
      <div className="text-[11px] text-[#9aa7bc]">{t("studio.printer_ams")}</div>
      <ul className="grid grid-cols-3 gap-1">
        {trays.map((tr) => (
          <li key={`${tr.unit}-${tr.slot}`} data-slot={tr.slot} data-active={tr.active || undefined}
            className={`flex items-center gap-1.5 rounded-[4px] border px-1.5 py-1 text-[11px] ${
              tr.active ? "border-[#69d7ff]/70 bg-[#163248]" : "border-[rgb(var(--hh-s-rand,42_54_75))]"}`}
            title={tr.active ? t("studio.printer_ams_active") : undefined}>
            <span className="inline-block h-3 w-3 shrink-0 rounded-full border border-[#e8eef8]/30"
              style={{ background: tr.color ?? "transparent" }} />
            <span className="text-[#9aa7bc]">{tr.slot + 1}</span>
            {tr.empty
              ? <span className="text-[#7f8ba0]">{t("studio.printer_ams_empty")}</span>
              : <span className="truncate text-[#e8eef8]">{`${tr.material}${tr.remain !== null ? ` ${tr.remain} %` : ""}`}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}
