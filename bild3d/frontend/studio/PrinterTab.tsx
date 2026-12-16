import { useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { bild3dApi, printerCameraUrl } from "../api"
import { errText } from "../errors"
import { PrinterAddForm } from "./PrinterAddForm"
import { PrinterControls } from "./PrinterControls"
import { PrinterDetails } from "./PrinterDetails"
import type { Printer } from "./types"
import { Note, Row, Section } from "./ui"

interface Props {
  printers: Printer[]
  onChanged: () => void
}

/** Reiter „Drucker“: Drucker anlegen (Maske, Code nur hin), eingetragene Drucker, letzter Status mit AMS/HMS, „Verbindung prüfen“,
 *  ein Kamerabild auf Klick (nie Dauerstrom) und die Steuerung (DA4: Licht, Pause/Weiter, Abbrechen mit Rückfrage, Tempo).
 *  Druckstart gibt es hier bewusst noch nicht (eigener Dialog mit Bestätigung). */
export function PrinterTab({ printers, onChanged }: Props) {
  const { t } = useTranslation("bild3d")
  const [busy, setBusy] = useState("")
  const [msg, setMsg] = useState<{ id: string; tone: "info" | "bad"; text: string } | null>(null)
  const [cam, setCam] = useState<{ id: string; nonce: number; state: "loading" | "ok" | "bad" } | null>(null)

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
    return (
      <Section title={t("studio.printer_title")}>
        <Note>{t("studio.printer_none")}</Note>
        <PrinterAddForm onAdded={onChanged} startOpen />
      </Section>
    )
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
              {s && <PrinterDetails s={s} />}
              {!p.has_access_code && <Note tone="warn">{t("studio.printer_no_code")}</Note>}
              <div className="flex flex-wrap gap-2">
                <CockpitButton disabled={busy === p.id || !p.has_access_code} onClick={() => test(p)}>
                  {busy === p.id ? t("studio.busy") : t("studio.printer_test")}
                </CockpitButton>
                <CockpitButton disabled={!p.has_access_code || (cam?.id === p.id && cam.state === "loading")}
                  onClick={() => setCam({ id: p.id, nonce: Date.now(), state: "loading" })}>
                  {cam?.id === p.id && cam.state === "loading" ? t("studio.busy") : t("studio.printer_camera")}
                </CockpitButton>
              </div>
              {msg?.id === p.id && <Note tone={msg.tone}>{msg.text}</Note>}
              {p.has_access_code && <PrinterControls p={p} onChanged={onChanged} />}
              {cam?.id === p.id && cam.state !== "bad" && (
                <img src={printerCameraUrl(p.id, cam.nonce)} alt={t("studio.printer_camera_alt", { name: p.name })}
                  className="w-full rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))]"
                  onLoad={() => setCam({ ...cam, state: "ok" })} onError={() => setCam({ ...cam, state: "bad" })} />
              )}
              {cam?.id === p.id && cam.state === "bad" && <Note tone="bad">{t("studio.printer_camera_failed")}</Note>}
            </li>
          )
        })}
      </ul>
      <PrinterAddForm onAdded={onChanged} />
      <Note>{t("studio.printer_no_start")}</Note>
    </Section>
  )
}
