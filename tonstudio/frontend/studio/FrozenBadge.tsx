import { Snowflake } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { MidiTrack } from "../types"
import { freezeState, retryFrozen, useFrozen } from "./frozen"
import { useStudio } from "./store"

/** Zeichen einer eingefrorenen Spur: fertig, rechnet gerade oder spielt noch über den Synthesizer */
export function FrozenBadge({ track }: { track: MidiTrack }) {
  const { t } = useTranslation("tonstudio")
  const song = useStudio((s) => s.song)
  const state = useFrozen((s) => (song ? freezeState(s, song, track) : "waiting"))
  const share = useFrozen((s) => (s.working?.id === track.id ? Math.round(s.working.share * 100) : 0))
  const bad = state === "memory" || state === "failed"
  const label = t(`frozen_${state}`, { share })
  return (
    <button
      type="button" data-frozen={state} aria-label={label} title={label} onClick={() => { if (bad) retryFrozen() }}
      className={`flex shrink-0 items-center gap-1 rounded-[4px] border px-1 text-[11px] ${bad ? "border-amber-300/50 text-amber-200" : "cursor-default border-[#69d7ff]/50 text-[#c8f2ff]"} ${state === "ready" ? "bg-[#69d7ff]/20" : "border-dashed"}`}
    >
      <Snowflake size={12} aria-hidden className={state === "working" ? "animate-pulse" : ""} />
      {state === "working" ? `${share} %` : bad ? "!" : state === "waiting" ? "…" : ""}
    </button>
  )
}
