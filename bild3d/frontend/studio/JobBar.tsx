import { useTranslation } from "react-i18next"
import { percent } from "../jobView"
import type { QueueEntry } from "./studioView"

interface Props {
  entries: QueueEntry[]
  onCancel: (e: QueueEntry) => void
}

const TONE: Record<string, string> = {
  done: "text-emerald-300", failed: "text-rose-300", cancelled: "text-[#9aa7bc]",
  queued: "text-amber-200", running: "text-sky-300", post: "text-sky-300",
}

/** Auftragsleiste unten: Bild→3D und „Druck vorbereiten“ in einer Zeile, laufende zuerst, mit Abbruch. */
export function JobBar({ entries, onCancel }: Props) {
  const { t } = useTranslation("bild3d")
  if (entries.length === 0) return <p className="px-3 py-2 text-xs text-[#7f8ba0]">{t("studio.bar_empty")}</p>
  return (
    <ul className="flex gap-2 overflow-x-auto px-3 py-2" data-testid="bild3d-jobbar">
      {entries.map((e) => (
        <li key={`${e.kind}-${e.id}`} data-kind={e.kind} data-state={e.state}
          className="flex min-w-[180px] shrink-0 items-center gap-2 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] px-2 py-1 text-xs">
          <span className="text-[#9aa7bc]">{t(`studio.kind_${e.kind}`)}</span>
          <span className="max-w-[140px] truncate text-[#e8eef8]" title={e.label}>{e.label}</span>
          <span className={TONE[e.state] ?? "text-[#9aa7bc]"}>
            {e.progress !== null ? `${percent(e.progress)} %` : t(`state_${e.state}`)}
          </span>
          {e.active && (
            <button type="button" onClick={() => onCancel(e)} title={t("cancel")} aria-label={t("cancel")}
              className="ml-auto rounded px-1 text-rose-200 hover:bg-rose-400/10">×</button>
          )}
        </li>
      ))}
    </ul>
  )
}
