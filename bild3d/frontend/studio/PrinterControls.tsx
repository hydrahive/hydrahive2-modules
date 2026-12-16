import { useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { bild3dApi } from "../api"
import { errText } from "../errors"
import type { Printer } from "./types"
import { Note } from "./ui"

const ACTIVE = ["RUNNING", "PREPARE", "SLICING"]
export const SPEEDS = [1, 2, 3, 4] as const

/** Welche Knöpfe passen zum Zustand? Pause nur bei laufendem Druck, Weiter nur pausiert, Stop/Tempo bei beidem. */
export function controlsFor(state?: string): { pause: boolean; resume: boolean; stop: boolean; speed: boolean } {
  const active = !!state && ACTIVE.includes(state)
  const paused = state === "PAUSE"
  return { pause: active, resume: paused, stop: active || paused, speed: active || paused }
}

/** Rückfrage vor dem Abbrechen (DA4: „Stop mit Rückfrage“). Erst „Ja“ sendet `stop` mit `confirm: true`. */
export function StopConfirm({ busy, onYes, onNo }: { busy: boolean; onYes: () => void; onNo: () => void }) {
  const { t } = useTranslation("bild3d")
  return (
    <div role="alertdialog" data-stop-confirm className="space-y-1 rounded-[4px] border border-[#ff7b7b]/60 bg-[#3a1c22] p-2">
      <div className="text-[12px] text-[#e8eef8]">{t("studio.printer_stop_confirm")}</div>
      <div className="flex gap-2">
        <CockpitButton disabled={busy} onClick={onYes}>{t("studio.printer_stop_yes")}</CockpitButton>
        <CockpitButton disabled={busy} onClick={onNo}>{t("studio.printer_stop_no")}</CockpitButton>
      </div>
    </div>
  )
}

/** Steuerung im Reiter Drucker (DA4): Licht, Pause/Weiter je nach Zustand, Abbrechen mit Rückfrage, Tempo 1..4. */
export function PrinterControls({ p, onChanged }: { p: Printer; onChanged: () => void }) {
  const { t } = useTranslation("bild3d")
  const [busy, setBusy] = useState(false)
  const [askStop, setAskStop] = useState(false)
  const [msg, setMsg] = useState<{ tone: "info" | "bad"; text: string } | null>(null)
  const s = p.status ?? undefined
  const c = controlsFor(s?.gcode_state)
  const lightOn = s?.lights?.chamber_light === "on"
  const off = busy || !p.has_access_code

  async function run(fn: () => Promise<unknown>) {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
      setMsg({ tone: "info", text: t("studio.printer_sent") })
      onChanged()
    } catch (e) {
      setMsg({ tone: "bad", text: errText(e) })
    } finally {
      setBusy(false)
      setAskStop(false)
    }
  }

  return (
    <div className="space-y-1" data-printer-controls>
      <div className="flex flex-wrap items-center gap-2">
        <CockpitButton disabled={off} onClick={() => run(() => bild3dApi.printerLight(p.id, !lightOn))}>
          {lightOn ? t("studio.printer_light_switch_off") : t("studio.printer_light_switch_on")}
        </CockpitButton>
        {c.pause && <CockpitButton disabled={off} onClick={() => run(() => bild3dApi.printerPause(p.id))}>{t("studio.printer_pause")}</CockpitButton>}
        {c.resume && <CockpitButton disabled={off} onClick={() => run(() => bild3dApi.printerResume(p.id))}>{t("studio.printer_resume")}</CockpitButton>}
        {c.stop && <CockpitButton disabled={off || askStop} onClick={() => setAskStop(true)}>{t("studio.printer_stop")}</CockpitButton>}
        {c.speed && (
          <label className="flex items-center gap-1 text-[11px] text-[#9aa7bc]">
            {t("studio.printer_speed")}
            <select data-speed disabled={off} value={s?.spd_lvl ?? 2}
              onChange={(e) => { const lvl = Number(e.target.value); run(() => bild3dApi.printerSpeed(p.id, lvl)) }}
              className="rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-transparent px-1 py-0.5 text-[#e8eef8]">
              {SPEEDS.map((l) => <option key={l} value={l}>{t(`studio.printer_speed_${l}`)}</option>)}
            </select>
          </label>
        )}
      </div>
      {askStop && <StopConfirm busy={busy} onYes={() => run(() => bild3dApi.printerStop(p.id))} onNo={() => setAskStop(false)} />}
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}
    </div>
  )
}
