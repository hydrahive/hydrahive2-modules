import { useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { bild3dApi, type PrinterCreate } from "../api"
import { errText } from "../errors"
import { Field, inputCls, Note } from "./ui"

const EMPTY: PrinterCreate = { name: "", host: "", serial: "", access_code: "" }

/** Prüfung im Browser nur fürs Ausfüllen; maßgeblich ist der Server (privates Netz, Seriennummer-Muster). */
export function missingPrinterFields(f: PrinterCreate): (keyof PrinterCreate)[] {
  return (Object.keys(EMPTY) as (keyof PrinterCreate)[]).filter((k) => !f[k].trim())
}

/** Maske „Drucker anlegen“ (P1): Name, IP, Seriennummer, Zugangscode (Passwortfeld). Der Code geht einmal per POST
 *  an den Server und landet im Kern-Credential-Store; er kommt nie zurück und wird nach dem Senden aus dem Formular
 *  gelöscht – auch bei einem Fehler. */
export function PrinterAddForm({ onAdded, startOpen = false }: { onAdded: () => void; startOpen?: boolean }) {
  const { t } = useTranslation("bild3d")
  const [open, setOpen] = useState(startOpen)
  const [f, setF] = useState<PrinterCreate>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")
  const missing = missingPrinterFields(f)
  const set = (k: keyof PrinterCreate) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  async function save() {
    setBusy(true)
    setErr("")
    try {
      await bild3dApi.printerCreate({ ...f, name: f.name.trim(), host: f.host.trim(), serial: f.serial.trim() })
      setF(EMPTY)
      setOpen(false)
      onAdded()
    } catch (e) {
      setF((cur) => ({ ...cur, access_code: "" }))
      setErr(errText(e))
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return <CockpitButton type="button" onClick={() => setOpen(true)}>{t("studio.printer_add")}</CockpitButton>
  }
  return (
    <form className="space-y-2" data-printer-form="" autoComplete="off"
      onSubmit={(e) => { e.preventDefault(); if (!missing.length && !busy) void save() }}>
      <Field label={t("studio.printer_f_name")}>
        <input className={inputCls} value={f.name} maxLength={80} onChange={set("name")} placeholder="H3C" />
      </Field>
      <Field label={t("studio.printer_f_host")} hint={t("studio.printer_f_host_hint")}>
        <input className={inputCls} value={f.host} inputMode="decimal" onChange={set("host")} placeholder="192.168.178.204" />
      </Field>
      <Field label={t("studio.printer_f_serial")}>
        <input className={inputCls} value={f.serial} onChange={set("serial")} spellCheck={false} />
      </Field>
      <Field label={t("studio.printer_f_code")} hint={t("studio.printer_f_code_hint")}>
        <input type="password" name="bild3d-access-code" autoComplete="new-password" className={inputCls}
          value={f.access_code} onChange={set("access_code")} />
      </Field>
      {err && <Note tone="bad">{err}</Note>}
      <div className="flex flex-wrap gap-2">
        <CockpitButton type="submit" tone="primary" disabled={busy || missing.length > 0}>
          {busy ? t("studio.busy") : t("studio.printer_save")}
        </CockpitButton>
        <CockpitButton type="button" disabled={busy} onClick={() => { setF(EMPTY); setErr(""); setOpen(false) }}>
          {t("studio.printer_cancel")}
        </CockpitButton>
      </div>
    </form>
  )
}
