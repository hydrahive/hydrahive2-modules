import { RotateCw } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { AnyProposal } from "../../edit/arrangement"
import { isLyrics } from "../../edit/lyricsProposal"
import type { ProposalState } from "../../edit/proposals"
import type { Song } from "../../types"
import { failureText } from "../failure"
import { Frame } from "../piano/ToolWindow"
import { acceptProposal, discardProposal, restoreProposal } from "./actions"
import { endListening, setAlone, useListen } from "./listen"
import { ProposalRow } from "./ProposalRow"
import { loadProposals, stateOf, useProposals } from "./store"
import { useProposalsWindow } from "./window"

interface Props {
  song: Song
  anchor: { current: HTMLElement | null }
  onClose: () => void
}

/** Vorschläge von Agenten: anhören, übernehmen, verwerfen. Bleibt offen, während man im Song weiterarbeitet. */
export function ProposalsWindow({ song, anchor, onClose }: Props) {
  const { t, i18n } = useTranslation("tonstudio")
  const { items, wanted, unreadable, loading, error, failed } = useProposals()
  const { id: heard, alone } = useListen()
  const shown = useProposalsWindow((s) => s.shown)
  const [said, setSaid] = useState("")
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => endListening, [])
  useEffect(() => setSaid(""), [song.id])
  // Der Knopf mit dem Fokus verschwindet mit seiner Zeile. Ohne Fokus träfen Tasten die Blöcke im Song.
  // Lag er vorher woanders, bleibt er dort: Eine neu geladene Liste holt ihn nicht her.
  const inside = box.current?.contains(document.activeElement) ?? false
  useEffect(() => { if (inside && document.activeElement === document.body) box.current?.focus({ preventScroll: true }) }, [items, wanted])

  // Im Song angeklickt: zu seiner Zeile gehen, auch beim zweiten Klick auf denselben
  useEffect(() => {
    const row = shown && box.current?.querySelector<HTMLElement>(`[data-proposal="${CSS.escape(shown.id)}"]`)
    row?.scrollIntoView({ block: "nearest" })
    row?.focus({ preventScroll: true })
  }, [shown])

  const why = (e: unknown) => failureText(e, i18n.language, t("offline"))
  const all = (items ?? []).map((item) => ({ item, state: stateOf(item, wanted) }))
  const open = all.filter((x) => x.state === "open")
  const done = all.filter((x) => x.state !== "open")
  const tell = (item: AnyProposal, state: ProposalState) => setSaid(t(state === "accepted" && isLyrics(item) ? "proposal_lyrics_said" : `proposal_said_${state}`, { title: item.title, interpolation: { escapeValue: false } }))
  const row = ({ item, state }: (typeof all)[number]) => (
    <ProposalRow
      key={item.id} song={song} item={item} state={state} heard={heard === item.id} shown={shown?.id === item.id}
      onAccept={() => void acceptProposal(item.id).then((ok) => { if (ok) tell(item, "accepted") })}
      onDiscard={() => { discardProposal(item.id); tell(item, "discarded") }}
      onRestore={() => { restoreProposal(item.id); tell(item, "open") }}
    />
  )
  return (
    <Frame label={t("proposals")} title={<p className="min-w-0 truncate text-sm font-black text-[#e8eef8]">{t("proposals")}</p>} width={420} ownKeys anchor={anchor} onClose={onClose}>
      <div ref={box} tabIndex={-1} data-proposals-window className="flex flex-col gap-3 outline-none">
        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-1.5" title={t("proposals_alone_hint")}>
            <input type="checkbox" checked={alone} onChange={(e) => setAlone(e.target.checked)} />{t("proposals_alone")}
          </label>
          <CockpitButton className="px-1.5 py-1" aria-label={t("proposals_reload")} title={t("proposals_reload")} aria-busy={loading} onClick={() => void loadProposals()}>
            <RotateCw size={13} aria-hidden className={loading ? "animate-spin" : ""} />
          </CockpitButton>
        </div>
        {error !== null && <p role="alert" className="text-rose-200">{t("proposals_failed", { why: why(error) })}</p>}
        {failed && <p role="alert" className="text-amber-200">{t(failed.waiting ? "proposals_unsent" : "proposals_refused", { why: why(failed.error) })}</p>}
        <p role="status" className={said ? "break-words text-[#c8f2ff]" : "sr-only"}>{said}</p>
        {items === null ? error === null && <p>{t("proposals_loading")}</p> : open.length === 0 ? <p>{t("proposals_none")}</p> : (
          <ul aria-label={t("proposals_open")} className="flex max-h-[45vh] flex-col gap-2 overflow-y-auto">{open.map(row)}</ul>
        )}
        {unreadable > 0 && <p>{t("proposals_unreadable", { count: unreadable })}</p>}
        {done.length > 0 && (
          <section className="flex flex-col gap-1.5 border-t border-[rgb(var(--hh-s-rand,42_54_75))] pt-2">
            <b className="text-[#e8eef8]">{t("proposals_done")}</b>
            <ul aria-label={t("proposals_done")} className="flex max-h-[22vh] flex-col gap-1 overflow-y-auto">{done.map(row)}</ul>
          </section>
        )}
      </div>
    </Frame>
  )
}
