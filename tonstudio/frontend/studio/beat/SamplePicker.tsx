import { Pause, Play } from "lucide-react"
import { useMemo, useRef } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { fmtDuration } from "../../api"
import { displayName, groupLibrary } from "../../libraryView"
import type { LibraryItem } from "../../types"
import { useSinglePlayer } from "../../useSinglePlayer"
import { failureText } from "../failure"
import { PICK, useKept } from "../piano/ToolWindow"
import { focus } from "./beatLook"
import { putSample } from "./sampleActions"
import { MAX_SAMPLE_MB, useSamples } from "./sampleStore"

interface Props {
  trackId: string
  pitch: number
  /** Eintrag, der gerade auf der Zeile liegt */
  current: LibraryItem | undefined
}

/** Kurze Klänge brauchen Nachkommastellen, „0:00“ sagte nichts. */
const length = (seconds: number | null, language: string) =>
  seconds && seconds < 10 ? `${seconds.toLocaleString(language, { maximumFractionDigits: 2 })} s` : fmtDuration(seconds)

/** Datei aus der Bibliothek wählen, anhören oder eine neue hochladen */
export function SamplePicker({ trackId, pitch, current }: Props) {
  const { t, i18n } = useTranslation("tonstudio")
  const { projectId, items, error, busy, failed, load, upload } = useSamples()
  const [{ query }, keep] = useKept("sample", { query: "" })
  const input = useRef<HTMLInputElement>(null)
  const player = useSinglePlayer(projectId)
  const groups = useMemo(() => groupLibrary(items ?? [], "new", query), [items, query])
  const why = (e: unknown) => failureText(e, i18n.language, t("offline"))
  return (
    <div role="group" aria-label={t("library")} className="flex flex-col gap-1.5">
      <div className="flex gap-1">
        <input type="search" aria-label={t("sample_search")} placeholder={t("sample_search")} value={query} onChange={(e) => keep({ query: e.target.value })} className={`${PICK} flex-1 placeholder:text-[#9aa7bc]/70`} />
        <input
          ref={input} type="file" accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac,.opus" hidden data-sample
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ""
            if (file) void upload(file, trackId, pitch)
          }}
        />
        <CockpitButton className="px-2 py-1" disabled={busy} title={t("sample_upload_hint")} onClick={() => input.current?.click()}>{busy ? t("uploading") : t("upload")}</CockpitButton>
      </div>
      {failed && (
        <p role="alert" className="break-words rounded-[4px] border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-rose-200">
          {t("sample_failed", { name: failed.name, reason: failed.error === null ? t("sample_too_big", { limit: MAX_SAMPLE_MB }) : why(failed.error) })}
        </p>
      )}
      {error !== null && (
        <div role="alert" className="flex items-center gap-2 text-rose-200">
          <span className="min-w-0 flex-1 break-words">{t("sample_list_failed", { reason: why(error) })}</span>
          <CockpitButton className="px-2 py-1" onClick={() => void load(projectId)}>{t("sample_again")}</CockpitButton>
        </div>
      )}
      <div className="flex h-44 flex-col gap-1.5 overflow-y-auto rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] p-1" style={{ scrollbarWidth: "thin" }}>
        {!items && error === null && <p role="status" className="p-1">{t("sample_loading")}</p>}
        {items && groups.length === 0 && <p role="status" className="p-1">{items.length > 0 ? t("sample_none") : t("sample_empty")}</p>}
        {groups.map(({ g, list }) => (
          <div key={g} role="group" aria-label={t(`group_${g}`)}>
            <p aria-hidden className="px-1 text-[10px] font-bold uppercase tracking-[0.1em]">{t(`group_${g}`)}</p>
            {list.map((item) => {
              const name = displayName(item, (date) => t("song_from", { date }))
              const plays = player.playing && player.current === item.source_rel
              const listen = plays ? t("sample_stop", { name }) : t("beat_listen", { name })
              const on = item === current
              return (
                <div key={item.source_rel} data-sample-item={item.source_rel} className={`flex items-center rounded-[4px] ${on ? "bg-[#163248] text-[#c8f2ff]" : "text-[#e8eef8] hover:bg-white/[0.07]"}`}>
                  <button type="button" aria-label={listen} title={listen} onClick={() => player.toggle(item.source_rel)} className={`shrink-0 rounded-[4px] p-1 text-[#69d7ff] ${focus}`}>
                    {plays ? <Pause size={12} aria-hidden /> : <Play size={12} aria-hidden />}
                  </button>
                  <button
                    type="button" aria-pressed={on} title={name} onClick={() => putSample(trackId, pitch, item.source_rel)}
                    className={`flex min-w-0 flex-1 items-center gap-2 rounded-[4px] px-1 py-0.5 text-left ${focus}`}
                  >
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    <span className="shrink-0 tabular-nums text-[#9aa7bc]">{length(item.duration, i18n.language)}</span>
                  </button>
                </div>
              )
            })}
          </div>
        ))}
      </div>
      {player.element}
    </div>
  )
}
