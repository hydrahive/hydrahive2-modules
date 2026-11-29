import { useTranslation } from "react-i18next"
import { adminInputClass } from "@/features/cockpit/admin/ui"
import { DAY_CODES, type DayCode, type Freq, type RepeatChoice } from "./recurrence"

interface Props {
  value: RepeatChoice
  /** Wochentag des Beginns – wird bei „Wöchentlich“ vorausgewählt. */
  startDay: DayCode
  onChange: (v: RepeatChoice) => void
}

const FREQS: Freq[] = ["none", "daily", "weekly", "monthly", "yearly"]
const UNIT: Record<Exclude<Freq, "none">, string> = { daily: "unitDay", weekly: "unitWeek", monthly: "unitMonth", yearly: "unitYear" }

const pill = (on: boolean) =>
  `rounded-[4px] border px-3 py-1.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45 ${
    on ? "border-[#69d7ff]/50 bg-[#163248] text-[#c8f2ff]" : "border-s-rand bg-s-innen text-[#9aa7bc] hover:border-s-rand-hover hover:text-[#e8eef8]"}`

/** Wiederholung als Knöpfe und kurze Sätze – der RRULE-Text entsteht erst beim Speichern. */
export function RepeatPicker({ value, startDay, onChange }: Props) {
  const { t } = useTranslation("familie")
  const set = (patch: Partial<RepeatChoice>) => onChange({ ...value, ...patch })
  const pickFreq = (freq: Freq) =>
    set({ freq, days: freq === "weekly" && value.days.length === 0 ? [startDay] : value.days })
  const toggleDay = (d: DayCode) => {
    const days = value.days.includes(d) ? value.days.filter((x) => x !== d) : [...value.days, d]
    if (days.length > 0) set({ days })      // mindestens ein Wochentag bleibt gewählt
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("dialog.repeat")}>
        {FREQS.map((f) => (
          <button key={f} type="button" aria-pressed={value.freq === f} onClick={() => pickFreq(f)} className={pill(value.freq === f)}>
            {t(`repeat.${f}`)}
          </button>
        ))}
      </div>

      {value.freq !== "none" && (
        <div className="space-y-3 rounded-[4px] border border-s-rand bg-s-tief p-3">
          <div className="flex flex-wrap items-center gap-2 text-sm text-[#d4deeb]">
            <span>{t("repeat.every")}</span>
            <input
              type="number" min={1} max={99} value={value.interval} aria-label={t("repeat.every")}
              onChange={(e) => set({ interval: Math.max(1, Math.min(99, Number(e.target.value) || 1)) })}
              className={`${adminInputClass} !w-16 text-center`}
            />
            <span>{t(`repeat.${UNIT[value.freq]}`)}</span>
          </div>

          {value.freq === "weekly" && (
            <div>
              <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa7bc]">{t("repeat.onDays")}</p>
              <div className="flex flex-wrap gap-1">
                {DAY_CODES.map((d) => (
                  <button key={d} type="button" aria-pressed={value.days.includes(d)} onClick={() => toggleDay(d)}
                    className={`${pill(value.days.includes(d))} min-w-10 !px-2`}>
                    {t(`repeat.daysShort.${d}`)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {value.freq === "monthly" && (
            <label className="flex cursor-pointer items-center gap-2 text-sm text-[#d4deeb]">
              <input type="checkbox" checked={value.lastDay} onChange={(e) => set({ lastDay: e.target.checked })} className="h-4 w-4 accent-[#69d7ff]" />
              {t("repeat.lastDay")}
            </label>
          )}

          <div>
            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa7bc]">{t("repeat.end")}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" aria-pressed={value.end === "never"} onClick={() => set({ end: "never" })} className={pill(value.end === "never")}>{t("repeat.endNever")}</button>
              <button type="button" aria-pressed={value.end === "until"} onClick={() => set({ end: "until" })} className={pill(value.end === "until")}>{t("repeat.endUntil")}</button>
              {value.end === "until" && (
                <input type="date" value={value.until} aria-label={t("repeat.endUntil")} onChange={(e) => set({ until: e.target.value })} className={`${adminInputClass} !w-40`} />
              )}
              <button type="button" aria-pressed={value.end === "count"} onClick={() => set({ end: "count" })} className={pill(value.end === "count")}>{t("repeat.endCount")}</button>
              {value.end === "count" && (
                <>
                  <input type="number" min={1} max={1000} value={value.count} aria-label={t("repeat.endCount")}
                    onChange={(e) => set({ count: Math.max(1, Math.min(1000, Number(e.target.value) || 1)) })}
                    className={`${adminInputClass} !w-20 text-center`} />
                  <span className="text-sm text-[#d4deeb]">{t("repeat.times")}</span>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
