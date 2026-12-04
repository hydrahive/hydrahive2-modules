import { useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { bild3dApi } from "../api"
import { errText } from "../errors"
import { fmtMinutes } from "./studioView"
import type { Printer } from "./types"
import { Note, Row, Section } from "./ui"

interface Props {
  printers: Printer[]
  onChanged: () => void
}

/** Reiter „Drucker“ (S4, nur lesen): eingetragene Drucker, letzter Status, „Verbindung prüfen“.
 *  Druckstart gibt es hier bewusst noch nicht – er kommt als eigener Dialog mit Bestätigung, wenn der H3C da ist. */
export function PrinterTab({ printers, onChanged }: Props) {
  const { t } = useTranslation("bild3d")
  const [busy, setBusy] = useState("")
  const [msg, setMsg] = useState<{ id: string; tone: "info" | "bad"; text: string } | null>(null)

  async function test(p: Printer) {
    setBusy(p.id)
    setMsg(null)
    try {
      await bild3dApi.printerTest(p.id)
      setMsg({ id: p.id, tone: "info", text: t("studio.printer_ok") })
      onChanged()
    } catch (e) {
      setMsg({ id: p.id, tone: "bad", text: errText(e) })
    } finally {
      setBusy("")
    }
  }

  if (printers.length === 0) {
    return <Section title={t("studio.printer_title")}><Note>{t("studio.printer_none")}</Note></Section>
  }
  return (
    <Section title={t("studio.printer_title")}>
      <ul className="space-y-2">
        {printers.map((p) => {
          const s = p.status ?? undefined
          return (
            <li key={p.id} data-printer={p.id} className="space-y-1 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] p-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-[#e8eef8]">{p.name}</span>
                <span className="text-[11px] text-[#9aa7bc]">{p.model || "Bambu Lab"}</span>
              </div>
              <Row k={t("studio.printer_state")} v={s?.gcode_state ?? t("studio.printer_unknown")} />
              {s && (
                <>
                  <Row k={t("studio.printer_nozzle")} v={`${s.nozzle_temper ?? "–"} / ${s.nozzle_target_temper ?? "–"} °C`} />
                  <Row k={t("studio.printer_bed")} v={`${s.bed_temper ?? "–"} / ${s.bed_target_temper ?? "–"} °C`} />
                  {typeof s.mc_percent === "number" && <Row k={t("studio.printer_progress")} v={`${s.mc_percent} % · ${fmtMinutes(s.mc_remaining_time)}`} />}
                </>
              )}
              {!p.has_access_code && <Note tone="warn">{t("studio.printer_no_code")}</Note>}
              <CockpitButton disabled={busy === p.id || !p.has_access_code} onClick={() => test(p)}>
                {busy === p.id ? t("studio.busy") : t("studio.printer_test")}
              </CockpitButton>
              {msg?.id === p.id && <Note tone={msg.tone}>{msg.text}</Note>}
            </li>
          )
        })}
      </ul>
      <Note>{t("studio.printer_no_start")}</Note>
    </Section>
  )
}
