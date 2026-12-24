import { Download } from "lucide-react"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { fmtDuration } from "../../api"
import type { MissingSource } from "../../engine/samples"
import type { ExportFile, Song } from "../../types"
import { levelText } from "../mixer/loudnessModel"
import { exportErrorText, isOff, isTooLarge, kindText, missingNames, openIds, percent, serverCode, sizeText, stepsOf, type Choice, type RunStep } from "./exportModel"
import { downloadUrl } from "./exportStore"
import { ExportError, type ExportReport, type StemAt } from "./job"

export const linkStyle = "inline-flex items-center gap-1.5 rounded-[4px] border border-[#69d7ff]/45 bg-[#163248] px-3 py-1.5 text-xs font-bold text-[#c8f2ff] outline-none hover:border-[#69d7ff]/70 focus-visible:ring-2 focus-visible:ring-[#69d7ff]"

/** `stem`: Einzelspur, die gerade dran ist, nur im Paket */
export function ExportProgress({ step, share, kind = "file", stem }: { step: RunStep; share: number; kind?: Choice["kind"]; stem: StemAt | null }) {
  const { t } = useTranslation("tonstudio")
  const done = percent(step, share, kind), steps = stepsOf(kind)
  return (
    <div data-export-progress={step}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        {/* Nur der Schritt meldet sich, die Prozente läse ein Vorleser sonst pausenlos vor. */}
        <p role="status" className="min-w-0 break-words font-bold text-[#e8eef8]">{t("export_step", { n: steps.indexOf(step) + 1, of: steps.length })} {t(`export_step_${step}`)}{stem && ` ${stem.name ? t("export_stem", { ...stem }) : t("export_stem_unnamed", { ...stem })}`}</p>
        <span aria-hidden className="shrink-0 whitespace-nowrap tabular-nums">{done} %</span>
      </div>
      <div role="progressbar" aria-label={t("export_progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={done} className="h-2 overflow-hidden rounded-full bg-[rgb(var(--hh-s-tief,13_20_32))]">
        <div className="h-full origin-left bg-[#69d7ff] transition-transform motion-reduce:transition-none" style={{ transform: `scaleX(${done / 100})` }} />
      </div>
      <p className="mt-2 text-xs">{t("export_running_hint")}</p>
    </div>
  )
}

const Files = ({ names }: { names: string[] }) => (
  <ul className="my-2 max-h-32 list-disc overflow-y-auto break-words pl-5 text-[#e8eef8]">{names.map((name) => <li key={name}>{name}</li>)}</ul>
)

/** Rückfrage vor dem Rendern */
export function ExportMissing({ missing, song }: { missing: readonly MissingSource[]; song: Song | null }) {
  const { t } = useTranslation("tonstudio")
  return (
    <div role="alert" data-export-missing>
      <p className="font-bold text-amber-200">{t("export_missing_title", { count: missing.length })}</p>
      <Files names={missingNames(missing, song)} />
      <p>{t("export_missing_text")}</p>
    </div>
  )
}

const Hint = ({ children }: { children: ReactNode }) => <p className="mt-2 rounded-[4px] border border-amber-300/40 bg-amber-300/10 px-2.5 py-1.5 text-amber-200">{children}</p>

export function ExportResult({ file, report, missing, song }: { file: ExportFile; report: ExportReport | null; missing: readonly MissingSource[]; song: Song | null }) {
  const { t, i18n } = useTranslation("tonstudio")
  const level = (value: number) => levelText(value, i18n.language)
  const off = { lu: level(Math.abs(report?.offBy ?? 0)), target: level(report?.target ?? 0) }
  const row = (label: string, value: string) => <div className="min-w-0"><dt className="text-[11px]">{label}</dt><dd className="tabular-nums text-[#e8eef8]">{value}</dd></div>
  return (
    <div data-export-result>
      <p role="status" className="break-words font-bold text-emerald-200">{t("export_done", { name: file.name })}</p>
      <dl className="my-3 grid grid-cols-2 gap-x-4 gap-y-2 min-[560px]:grid-cols-4">
        {row(t("export_duration"), fmtDuration(Math.round(file.duration)))}
        {row(t("export_file"), `${file.format.toUpperCase()}, ${sizeText(file.bytes, i18n.language)}`)}
        {report && row(t("export_result_loudness"), `${level(report.loudness)} LUFS`)}
        {report && row(t("export_result_peak"), `${level(report.truePeakDb)} dB`)}
      </dl>
      {report?.stems && <p className="mb-2">{t("export_package_values", { count: report.stems.count })}</p>}
      {report && <p>{report.target === null ? t("export_as_mixed") : report.offBy === null ? t("export_not_measurable") : report.limited ? t("export_limited") : t("export_not_limited")}</p>}
      {report && isOff(report) && <Hint>{report.offBy! < 0 ? t("export_off_quiet", off) : t("export_off_loud", off)}</Hint>}
      {report?.over && <Hint>{t(`export_over_${report.over}`)}</Hint>}
      {report?.stems && report.stems.clipped.length > 0 && <Hint>{t("export_stems_clipped", { names: report.stems.clipped.map((s) => s.name || t("export_stem_number", { n: s.n })).join(", ") })}</Hint>}
      {missing.length > 0 && <Hint>{t("export_without", { files: missingNames(missing, song).join(", ") })}</Hint>}
      <a href={downloadUrl(file.export_id)} download className={`${linkStyle} mt-3`} title={kindText(file, i18n.language)}><Download size={14} aria-hidden />{t("export_download")}</a>
    </div>
  )
}

interface FailureProps {
  error: unknown
  missing: readonly MissingSource[]
  song: Song | null
  onList: () => void
  onDiscard: (ids: string[]) => void
}
export function ExportFailure({ error, missing, song, onList, onDiscard }: FailureProps) {
  const { t, i18n } = useTranslation("tonstudio")
  const large = isTooLarge(error), code = serverCode(error), open = openIds(error)
  const text = large ? t("export_too_large") : error instanceof ExportError ? t(`export_problem_${error.code}`) : exportErrorText(error, i18n.language, t("export_offline"), t("export_server"))
  return (
    <div role="alert" data-export-failure className="mb-4 rounded-[4px] border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-200">
      <p>{text}</p>
      {large && missing.length > 0 && <Files names={missingNames(missing.filter((m) => isTooLarge(m.error)), song)} />}
      {(code === "exports_full" || code === "exports_open") && (
        <div className="mt-2 flex flex-wrap gap-2">
          {open.length > 0 && <CockpitButton onClick={() => onDiscard(open)}>{t("export_discard_open", { count: open.length })}</CockpitButton>}
          <CockpitButton onClick={onList}>{t("export_to_list")}</CockpitButton>
        </div>
      )}
    </div>
  )
}
