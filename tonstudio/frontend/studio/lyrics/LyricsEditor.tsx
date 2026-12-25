import { useDeferredValue, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { insertMarker, MAX_LYRICS, nextVerse, splitLyrics } from "../../core/lyrics"
import { estimateLines, SYLLABLE_LANGUAGES, type SyllableLanguage } from "../../core/syllables"
import type { Song } from "../../types"
import { PICK } from "../piano/ToolWindow"
import { editLyrics, keepMine, loadLyrics, saveLyrics, takeOther, useLyrics, type LyricsDraft } from "./lyricsStore"
import { LyricsLinks } from "./LyricsLinks"
import { LyricsVersions } from "./LyricsVersions"

const small = "px-1.5 py-0.5"

/** Liedtext eines Songs: schreiben, Marken setzen, Silben zählen, Abschnitten zuordnen */
export function LyricsEditor({ song, projectId }: { song: Song; projectId: string }) {
  const { t } = useTranslation("tonstudio")
  const draft = useLyrics((s) => s.songs[song.id])
  if (draft?.status === "ready") return <Editor song={song} draft={draft} />
  return draft?.status === "failed" ? (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-rose-200">
      <span className="min-w-0 flex-1">{draft.error}</span>
      <CockpitButton className={small} onClick={() => void loadLyrics(projectId, song.id)}>{t("lyrics_reload")}</CockpitButton>
    </div>
  ) : <p role="status">{t("lyrics_loading")}</p>
}

function Editor({ song, draft }: { song: Song; draft: LyricsDraft }) {
  const { t, i18n } = useTranslation("tonstudio")
  const field = useRef<HTMLTextAreaElement>(null), counts = useRef<HTMLPreElement>(null)
  const chosen = useLyrics((s) => s.language), language: SyllableLanguage = chosen ?? (i18n.language.startsWith("en") ? "en" : "de")
  const [row, setRow] = useState(0)
  const { text, saved, version, saving, replacing, conflict, error } = draft, id = song.id
  const shown = useDeferredValue(text)
  const syllables = useMemo(() => estimateLines(shown, language), [shown, language]), blocks = useMemo(() => splitLyrics(shown), [shown])
  const here = syllables[row] ?? null, sum = syllables.reduce<number>((a, n) => a + (n ?? 0), 0)

  function insert(name: string) {
    if (replacing) return
    const el = field.current!, { at, piece } = insertMarker(text, el.selectionStart, name)
    el.focus()
    el.setSelectionRange(at, at)
    // So bleibt Strg+Z im Textfeld heil. Kann ein Browser das nicht, kommt der Text direkt hinein.
    if (!document.execCommand("insertText", false, piece)) editLyrics(id, text.slice(0, at) + piece + text.slice(at))
  }
  return (
    <div data-lyrics className="flex min-w-0 flex-col gap-1.5 text-xs">
      <div role="group" aria-label={t("lyrics_markers")} className="flex flex-wrap items-center gap-1">
        {/* Der Druck nimmt dem Textfeld den Fokus nicht: Sonst würde jede Marke eine eigene Version. */}
        {["Intro", nextVerse(blocks), "Pre-Chorus", "Chorus", "Bridge", "Outro"].map((name) => (
          <CockpitButton key={name.replace(/\d+/, "")} className={small} aria-label={t("lyrics_insert", { name })} title={t("lyrics_insert", { name })} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(name)}>[{name}]</CockpitButton>
        ))}
        <label className="ml-auto flex items-center gap-1">{t("lyrics_language")}
          <select value={language} onChange={(e) => useLyrics.setState({ language: e.target.value as SyllableLanguage })} className={PICK}>
            {SYLLABLE_LANGUAGES.map((x) => <option key={x} value={x}>{t(`lyrics_language_${x}`)}</option>)}
          </select>
        </label>
      </div>
      <div className="flex h-60 min-h-32 resize-y overflow-hidden rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] text-sm leading-5 focus-within:ring-2 focus-within:ring-[#69d7ff]">
        {/* Ohne Umbruch steht jede Zahl neben ihrer Zeile. */}
        <textarea
          ref={field} aria-label={t("produce_lyrics")} aria-describedby="lyrics-row" placeholder={t("produce_lyrics_hint")} maxLength={MAX_LYRICS} wrap="off" spellCheck={false} readOnly={replacing} value={text}
          onChange={(e) => editLyrics(id, e.target.value)} onBlur={() => void saveLyrics(id)}
          onSelect={(e) => setRow(e.currentTarget.value.slice(0, e.currentTarget.selectionStart).split("\n").length - 1)}
          onScroll={(e) => { counts.current!.style.transform = `translateY(${-e.currentTarget.scrollTop}px)` }}
          className="h-full min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 leading-5 text-[#e8eef8] outline-none"
        />
        <div title={t("lyrics_estimate")} aria-hidden className="w-9 shrink-0 overflow-hidden border-l border-[rgb(var(--hh-s-rand,42_54_75))] py-1.5">
          <pre ref={counts} data-syllables className="pr-2 text-right font-sans leading-5 tabular-nums text-[#c8f2ff]">{syllables.map((n) => n ?? "").join("\n")}</pre>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <p id="lyrics-row">{here === null ? t("lyrics_sum", { n: sum }) : t("lyrics_row", { row: row + 1, n: here, sum })}</p>
        <p role="status" data-lyrics-version={version} data-lyrics-state={saving ? "saving" : text === saved ? "saved" : "open"}>
          {saving ? t("lyrics_saving") : text !== saved ? t("lyrics_open") : version > 0 ? t("lyrics_saved", { version }) : ""}
        </p>
      </div>
      {error !== null && (
        <div role="alert" className="flex flex-col gap-1.5 text-rose-200">
          <p>{error}{conflict && ` ${t("lyrics_conflict_choice")}`}</p>
          {conflict ? (
            <>
              <details><summary className="cursor-pointer">{t("lyrics_conflict_show", { version: conflict.version })}</summary>
                <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap font-sans text-[#e8eef8]">{conflict.text || t("lyrics_empty")}</pre>
              </details>
              <div className="flex flex-wrap gap-1.5">
                <CockpitButton tone="primary" className={small} onClick={() => void keepMine(id)}>{t("lyrics_keep_mine")}</CockpitButton>
                <CockpitButton className={small} onClick={() => takeOther(id)}>{t("lyrics_take_other")}</CockpitButton>
              </div>
            </>
          ) : text !== saved && <CockpitButton className={`self-start ${small}`} onClick={() => void saveLyrics(id)}>{t("lyrics_retry")}</CockpitButton>}
        </div>
      )}
      <LyricsLinks sections={song.sections} blocks={blocks} />
      <LyricsVersions songId={id} draft={draft} />
    </div>
  )
}
