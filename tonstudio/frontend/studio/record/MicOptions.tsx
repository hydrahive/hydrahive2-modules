import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { micErrorText } from "../../engine/micErrors"
import { listMicrophones, watchMicrophones, type MicDevice } from "../../engine/microphone"
import { Group, PICK } from "../piano/ToolWindow"
import { micLevel, setMonitor, startMicTest, stopMicTest } from "./micRecorder"
import { setMicSettings, useMic } from "./micState"
import { useRecorder } from "./recorderState"

const FILTERS = ["echoCancellation", "noiseSuppression", "autoGainControl"] as const
/** Leiser zeigt der Balken nichts */
const FLOOR_DB = -60
/** Ab hier gilt es als übersteuert */
const LOUD = 0.99
const HOLD_MS = 1500

/** Gerät, Filter, Mithören und Test. Zu sehen, solange eine Audiospur gewählt ist. */
export function MicOptions() {
  const { t, i18n } = useTranslation("tonstudio")
  const { settings, monitor, testing, error } = useMic()
  const recording = useRecorder((s) => s.source === "mic" && s.state !== "off")
  const [devices, setDevices] = useState<MicDevice[]>([])
  useEffect(() => {
    let here = true
    const load = () => void listMicrophones().then((all) => { if (here) setDevices(all) }, (e: unknown) => useMic.setState({ error: e }))
    load()
    const off = watchMicrophones(load)
    return () => { here = false; off() }
  }, [testing, recording])          // Die Namen nennt der Browser erst, wenn das Mikrofon einmal offen war.
  useEffect(() => stopMicTest, [])
  const change = (next: Parameters<typeof setMicSettings>[0]) => { stopMicTest(); setMicSettings(next) }
  const known = !settings.deviceId || devices.some((d) => d.id === settings.deviceId)
  return (
    <Group title={t("mic")}>
      <select aria-label={t("mic_device")} disabled={recording} value={settings.deviceId ?? ""} onChange={(e) => change({ deviceId: e.target.value || undefined })} className={`${PICK} w-full`}>
        <option value="">{t("mic_default")}</option>
        {devices.map((d, i) => <option key={d.id} value={d.id}>{d.label || t("mic_unnamed", { n: i + 1 })}</option>)}
        {!known && <option value={settings.deviceId}>{t("mic_gone")}</option>}
      </select>
      <select aria-label={t("mic_channels")} disabled={recording} value={settings.stereo ? "stereo" : "mono"} onChange={(e) => change({ stereo: e.target.value === "stereo" })} className={`${PICK} w-full`}>
        <option value="mono">{t("mic_mono")}</option>
        <option value="stereo">{t("mic_stereo")}</option>
      </select>
      {FILTERS.map((name) => (
        <label key={name} className="flex items-center gap-2"><input type="checkbox" disabled={recording} checked={settings[name]} onChange={(e) => change({ [name]: e.target.checked })} />{t(`mic_${name}`)}</label>
      ))}
      <p>{t("mic_filters_hint")}</p>
      <label className="flex items-center gap-2"><input type="checkbox" checked={monitor} onChange={(e) => setMonitor(e.target.checked)} />{t("mic_monitor")}</label>
      <p className={monitor ? "text-amber-200" : ""}>{t("mic_monitor_hint")}</p>
      <CockpitButton data-mic-test={testing} disabled={recording} aria-pressed={testing} tone={testing ? "danger" : "default"} className="px-2 py-1" onClick={() => (testing ? stopMicTest() : void startMicTest())}>{testing ? t("mic_test_stop") : t("mic_test")}</CockpitButton>
      {(testing || recording) && <Level />}
      {/* Angesagt wird der Fehler schon von `MicNotice`. */}
      {error !== null && <p className="text-rose-200">{micErrorText(error, i18n.language)}</p>}
    </Group>
  )
}

/** Pegel des offenen Mikrofons. Gezeichnet wird an React vorbei, 60-mal je Sekunde. */
function Level() {
  const { t } = useTranslation("tonstudio")
  const bar = useRef<HTMLSpanElement>(null), meter = useRef<HTMLDivElement>(null)
  const [loud, setLoud] = useState(false)
  useEffect(() => {
    let frame = 0, last = -Infinity, shown = 0
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw)
      const level = micLevel(), db = level > 0 ? 20 * Math.log10(level) : -Infinity
      // Hoch sofort, herunter gemächlich: So lässt sich die Spitze ablesen.
      shown = Math.max(Math.min(1, Math.max(0, 1 - db / FLOOR_DB)), shown - 0.02)
      if (bar.current) bar.current.style.transform = `scaleX(${shown})`
      meter.current?.setAttribute("aria-valuenow", `${Math.round((shown - 1) * -FLOOR_DB)}`)
      if (level >= LOUD) last = now
      setLoud(now - last < HOLD_MS)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <>
      <div ref={meter} data-mic-level role="meter" aria-label={t("mic_level")} aria-valuemin={FLOOR_DB} aria-valuemax={0} aria-valuenow={FLOOR_DB} className="h-2.5 w-full overflow-hidden rounded-full bg-[rgb(var(--hh-s-tief,13_20_32))]">
        <span ref={bar} className={`block h-full origin-left ${loud ? "bg-rose-400" : "bg-emerald-300"}`} style={{ transform: "scaleX(0)" }} />
      </div>
      <p role="status" className={loud ? "font-bold text-rose-200" : ""}>{loud ? t("mic_too_loud") : t("mic_level_hint")}</p>
    </>
  )
}
