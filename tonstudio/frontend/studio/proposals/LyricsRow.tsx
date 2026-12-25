import { useDeferredValue, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { foldDiff, lineDiff, type FoldedLine } from "../../edit/lineDiff"
import { lyricsMoved, unlinked, type LyricsProposal, type LyricsSummary } from "../../edit/lyricsProposal"
import type { Song } from "../../types"
import { failureText } from "../failure"
import { loadLyrics, useLyrics } from "../lyrics/lyricsStore"
import { useStudio } from "../store"
import { fullProposal, useProposals } from "./store"

/** So viele Zeilen stehen sofort da, der Rest auf Knopfdruck: Zehntausende hielten die Seite auf. */
const MAX_SHOWN = 400
const LOOK: Record<"same" | "added" | "removed", string> = { same: "", added: "bg-emerald-400/10 text-emerald-200", removed: "bg-rose-400/10 text-rose-200" }
const SIGN = { same: " ", added: "+", removed: "−" }

/** Übernehmen geht erst, wenn der jetzige Liedtext bekannt ist. */
export const useLyricsReady = (songId: string): boolean => useLyrics((s) => { const d = s.songs[songId]; return d?.status === "ready" && !d.replacing })

/** Vorgeschlagener Liedtext neben dem jetzigen: was dazukommt, was wegfällt und welche Abschnitte ihren Text verlieren */
export function LyricsChange({ song, item }: { song: Song; item: LyricsSummary }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { id } = item
  const projectId = useStudio((s) => s.projectId)
  const full = useProposals((s) => s.texts[id])
  const draft = useLyrics((s) => s.songs[song.id])
  const [error, setError] = useState<unknown>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => { void loadLyrics(projectId, song.id) }, [projectId, song.id, tries])
  useEffect(() => {
    let gone = false
    setError(null)
    fullProposal(id).catch((e: unknown) => { if (!gone) setError(e) })
    return () => { gone = true }
  }, [id, tries])

  const failed = error !== null ? failureText(error, i18n.language, t("offline")) : draft?.status === "failed" ? draft.error : null
  if (failed !== null) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-rose-200">
        <span className="min-w-0 flex-1 break-words">{failed}</span>
        <CockpitButton className="px-1.5 py-0.5" onClick={() => setTries(tries + 1)}>{t("lyrics_reload")}</CockpitButton>
      </div>
    )
  }
  return full && draft?.status === "ready" ? <Change song={song} full={full} now={draft.text} /> : <p role="status">{t("lyrics_loading")}</p>
}

function Change({ song, full, now }: { song: Song; full: LyricsProposal; now: string }) {
  const { t } = useTranslation("tonstudio")
  const [all, setAll] = useState(false)
  // Verglichen wird mit dem, was jetzt dasteht, auch beim Tippen. Der Stand beim Ablegen dient nur dem Hinweis.
  const current = useDeferredValue(now)
  const lines = useMemo(() => foldDiff(lineDiff(current, full.text)), [current, full.text])
  const loose = useMemo(() => unlinked(song.sections, current, full.text), [song.sections, current, full.text])
  const count = (kind: FoldedLine["kind"]) => lines.reduce((n, line) => n + (line.kind === kind ? 1 : 0), 0)
  const added = count("added"), removed = count("removed"), shown = all ? lines : lines.slice(0, MAX_SHOWN)
  const names = loose.map((s) => s.name || t(`kind_${s.kind}`)).join(", ")
  return (
    <>
      <p data-lyrics-facts className="text-[11px] text-[#e8eef8]">
        {added + removed === 0 ? t("proposal_lyrics_same") : `${t("proposal_lyrics_added", { count: added })} · ${t("proposal_lyrics_removed", { count: removed })}`}
      </p>
      {lyricsMoved(current, full) && added + removed > 0 && <p data-lyrics-moved className="text-amber-200">{t("proposal_lyrics_moved")}</p>}
      {loose.length > 0 && <p data-lyrics-loose className="break-words text-amber-200">{t("proposal_lyrics_loose", { names, interpolation: { escapeValue: false } })}</p>}
      {added + removed > 0 && (
        <ol data-lyrics-diff tabIndex={0} aria-label={t("proposal_lyrics_diff")} className="max-h-56 overflow-y-auto rounded-[4px] bg-[rgb(var(--hh-s-tief,13_20_32))] py-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]">
          {shown.map((line, i) => line.kind === "gap" ? <li key={i} className="px-2 text-[11px] italic">{t("proposal_lyrics_gap", { count: line.count })}</li> : (
            <li key={i} data-line={line.kind} className={`flex gap-1.5 px-2 ${LOOK[line.kind]}`}>
              <span aria-hidden className="w-2 shrink-0 select-none">{SIGN[line.kind]}</span>
              {line.kind !== "same" && <span className="sr-only">{t(`proposal_lyrics_is_${line.kind}`)}</span>}
              <span className="min-w-0 whitespace-pre-wrap break-words">{line.text || "\u00a0"}</span>
            </li>
          ))}
        </ol>
      )}
      {shown.length < lines.length && <CockpitButton className="self-start px-1.5 py-0.5" onClick={() => setAll(true)}>{t("proposal_lyrics_all", { count: lines.length - shown.length })}</CockpitButton>}
    </>
  )
}
