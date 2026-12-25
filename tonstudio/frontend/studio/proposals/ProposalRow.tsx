import { Play, Square } from "lucide-react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { barAt } from "../../core/bars"
import { editErrorText } from "../../edit/errors"
import { arrangementProblem, isArrangement, type AnyProposal } from "../../edit/arrangement"
import { isLyrics } from "../../edit/lyricsProposal"
import { isMix, mixIsSet, mixProblem } from "../../edit/mixProposal"
import { targetProblem, type ProposalState, type ProposalSummary } from "../../edit/proposals"
import type { Song } from "../../types"
import { whenText } from "../mixer/mixActions"
import { ArrangementOrder } from "./ArrangementRow"
import { LyricsChange, useLyricsReady } from "./LyricsRow"
import { MixChanges } from "./MixRow"
import { listen } from "./listen"

interface Props {
  song: Song
  item: AnyProposal
  state: ProposalState
  heard: boolean
  /** Im Song angeklickt */
  shown: boolean
  onAccept: () => void
  onDiscard: () => void
  onRestore: () => void
}

/** Ein Vorschlag. Titel, Begründung und Namen stammen vom Agenten und erscheinen nur als Text. */
export function ProposalRow({ song, item, state, heard, shown, onAccept, onDiscard, onRestore }: Props) {
  const { t, i18n } = useTranslation("tonstudio")
  const { title, reason, kind, origin } = item
  const plain = { interpolation: { escapeValue: false } }
  const small = "shrink-0 px-2 py-0.5"
  const ready = useLyricsReady(song.id), same = isMix(item) && mixIsSet(song, item), waits = same || (isLyrics(item) && !ready)
  const head = (
    <span className="flex min-w-0 items-baseline gap-2">
      <b className="min-w-0 flex-1 break-words text-[#e8eef8]">{title}</b>
      <span className="shrink-0 text-[11px]">{t(`proposal_kind_${kind}`)}</span>
    </span>
  )
  if (state !== "open") {
    return (
      <li data-proposal={item.id} data-state={state} className="flex items-center gap-2 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] px-2 py-1">
        <span className="flex min-w-0 flex-1 flex-col">{head}<span className="text-[11px]">{t(`proposal_is_${state}`)}</span></span>
        <CockpitButton className={small} aria-label={t("proposal_restore_name", { title, ...plain })} title={t("proposal_restore_hint")} onClick={onRestore}>{t("proposal_restore")}</CockpitButton>
      </li>
    )
  }
  const problem = isLyrics(item) ? null : isMix(item) ? mixProblem(song, item) : isArrangement(item) ? arrangementProblem(song, item) : targetProblem(song, item.target)
  const why = `proposal-problem-${item.id}`
  return (
    <li tabIndex={-1} aria-label={title} data-proposal={item.id} data-state={state} data-shown={shown || undefined} className={`flex flex-col gap-1 outline-none rounded-[4px] border px-2 py-1.5 ${shown ? "bg-[#69d7ff]/10" : ""} ${heard || shown ? "border-[#69d7ff]" : "border-[rgb(var(--hh-s-rand,42_54_75))]"}`}>
      {head}
      {reason && <p className="max-h-24 overflow-y-auto break-words">{reason}</p>}
      {isLyrics(item) ? <LyricsChange song={song} item={item} why={why} /> : isArrangement(item) ? <ArrangementOrder song={song} item={item} heard={heard} problem={problem !== null} /> : isMix(item) ? <MixChanges song={song} item={item} /> : <NoteFacts song={song} item={item} />}
      <p className="break-words text-[11px]">{t("proposal_from", { agent: origin.agent || t("proposal_agent"), ...plain })} · {whenText(origin.created_at, i18n.language)}</p>
      {problem && <p id={why} className="text-amber-200">{editErrorText(problem, i18n.language)}</p>}
      {same && <p id={why}>{t("proposal_mix_same")}</p>}
      <span className="flex flex-wrap gap-1.5 pt-0.5">
        {!isLyrics(item) && <CockpitButton
          data-listen={heard ? "on" : "off"} className={`${small} flex items-center gap-1 aria-disabled:opacity-40`} tone={heard ? "primary" : "default"} aria-disabled={problem !== null} aria-describedby={problem ? why : undefined}
          aria-label={t(heard ? "proposal_listen_stop_name" : "proposal_listen_name", { title, ...plain })} onClick={() => { if (!problem) void listen(item.id) }}
        >{heard ? <Square size={11} aria-hidden /> : <Play size={11} aria-hidden />}{t(heard ? "proposal_listen_stop" : "proposal_listen")}</CockpitButton>}
        <CockpitButton
          data-accept className={`${small} aria-disabled:opacity-40`} tone="primary" aria-disabled={problem !== null || waits} aria-describedby={problem || waits ? why : undefined} aria-label={t("proposal_accept_name", { title, ...plain })}
          onClick={() => { if (!problem && !waits) onAccept() }}
        >{t("proposal_accept")}</CockpitButton>
        <CockpitButton data-discard className={small} aria-label={t("proposal_discard_name", { title, ...plain })} onClick={onDiscard}>{t("proposal_discard")}</CockpitButton>
      </span>
    </li>
  )
}

/** Wohin die Noten kommen und wie viele es sind */
function NoteFacts({ song, item }: { song: Song; item: ProposalSummary }) {
  const { t } = useTranslation("tonstudio")
  const { target } = item
  const plain = { interpolation: { escapeValue: false } }
  const track = song.tracks.find((x) => x.id === target.track_id)
  const where = target.new_track ? t("proposal_new_track", { name: target.new_track.name, ...plain })
    : track ? t("proposal_track", { name: track.name || t("proposal_track_unnamed"), ...plain }) : t("proposal_track_gone")
  const from = barAt(song.signature_map, item.tick_start).bar
  const to = barAt(song.signature_map, item.tick_start + item.length - 1).bar
  const rounds = Math.ceil(item.length / item.pattern_length)
  const facts = [
    where, to > from ? t("proposal_bars", { from, to }) : t("proposal_bar", { from }), t("proposal_notes", { count: item.notes }),
    ...(rounds > 1 ? [t("proposal_rounds", { count: rounds })] : []),
  ]
  return <p className="break-words text-[11px] text-[#e8eef8]">{facts.join(" · ")}</p>
}
