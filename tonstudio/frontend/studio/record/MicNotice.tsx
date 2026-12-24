import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { micErrorText } from "../../engine/micErrors"
import { exportErrorText } from "../export/exportModel"
import { useMic, type MicJob, type MicResult } from "./micState"
import { discardTake, retryTake } from "./micUploads"

const box = "flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[6px] border bg-[rgb(var(--hh-s-kopf,31_42_61))] px-3 py-2 text-sm shadow-xl shadow-black/40"

/** Was aus den Aufnahmen wird: Hochladen, Fehler mit neuem Versuch, Ergebnis. Schwebt, damit nichts verrutscht. */
export function MicNotice() {
  const { t, i18n } = useTranslation("tonstudio")
  const { jobs, result, error } = useMic()
  if (jobs.length === 0 && !result && error === null) return null
  return (
    <div data-mic-notice className="fixed bottom-20 left-1/2 z-40 flex w-max max-w-[min(92vw,44rem)] -translate-x-1/2 flex-col gap-1.5">
      {error !== null && (
        <div role="alert" className={`${box} border-rose-400/70 text-rose-200`}>
          <span className="min-w-0 flex-1 break-words">{micErrorText(error, i18n.language)}</span>
          <CockpitButton onClick={() => useMic.setState({ error: null })}>{t("close")}</CockpitButton>
        </div>
      )}
      {jobs.map((job) => <Job key={job.id} job={job} />)}
      {result && <Result result={result} />}
    </div>
  )
}

function Job({ job: { id, trackName, state, share, error } }: { job: MicJob }) {
  const { t, i18n } = useTranslation("tonstudio")
  const [asking, setAsking] = useState(false)
  const name = trackName || t("track_unnamed")
  if (state === "uploading") {
    return (
      <div data-mic-job="uploading" className={`${box} border-[#69d7ff]/60 text-[#c8f2ff]`}>
        <span role="status">{t("mic_uploading", { name })}</span><span aria-hidden className="tabular-nums">{Math.round(share * 100)} %</span>
      </div>
    )
  }
  return (
    <div role="alert" data-mic-job="failed" className={`${box} border-rose-400/70 text-rose-200`}>
      <span className="min-w-0 basis-full break-words">{t("mic_upload_failed", { name })} {exportErrorText(error, i18n.language, t("offline"), t("mic_server"))}</span>
      {asking ? (
        <>
          <span className="min-w-0 flex-1">{t("mic_discard_sure")}</span>
          <CockpitButton onClick={() => setAsking(false)}>{t("mic_keep")}</CockpitButton>
          <CockpitButton tone="danger" onClick={() => discardTake(id)}>{t("mic_discard")}</CockpitButton>
        </>
      ) : (
        <>
          <CockpitButton onClick={() => setAsking(true)}>{t("mic_discard")}</CockpitButton>
          <CockpitButton tone="primary" onClick={() => retryTake(id)}>{t("mic_retry")}</CockpitButton>
        </>
      )}
    </div>
  )
}

const SHOW_MS = 8000
/** Mehr Namen machen die Meldung nur lang */
const MOST_NAMES = 3

function Result({ result }: { result: MicResult }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { trackName, place, kept, missing, clipped, ended } = result
  const close = () => useMic.setState({ result: null })
  const plain = place === "track" && kept.length === 0 && missing === 0 && !clipped && !ended
  // Alles gut: Das muss niemand wegklicken.
  useEffect(() => {
    if (!plain) return
    const timer = setTimeout(close, SHOW_MS)
    return () => clearTimeout(timer)
  }, [plain, result])
  const seconds = missing.toLocaleString(i18n.language, { maximumFractionDigits: 2, minimumFractionDigits: 2 })
  return (
    <div role="status" data-mic-result={place} className={`${box} ${plain ? "border-emerald-400/60 text-emerald-200" : "border-amber-300/60 text-amber-200"}`}>
      <span className="min-w-0 flex-1 break-words">
        {t(`mic_done_${place}`, { name: trackName || t("track_unnamed") })}
        {place === "track" && kept.length > 0 && ` ${kept.length > MOST_NAMES ? t("mic_kept_many", { n: kept.length }) : t("mic_kept", { names: kept.join(", ") })}`}
        {missing > 0 && ` ${t("mic_missing", { seconds })}`}
        {clipped && ` ${t("mic_clipped")}`}
        {ended && ` ${micErrorText(ended, i18n.language)}`}
      </span>
      <CockpitButton onClick={close}>{t("close")}</CockpitButton>
    </div>
  )
}
