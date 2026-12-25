import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { tonstudioApi } from "../../api"
import type { LyricsVersion, SongLyrics } from "../../types"
import { PICK } from "../piano/ToolWindow"
import { restoreLyrics, type LyricsDraft } from "./lyricsStore"

/** Frühere Versionen ansehen und zurückholen */
export function LyricsVersions({ songId, draft: { projectId, version, saving, conflict } }: { songId: string; draft: LyricsDraft }) {
  const { t, i18n } = useTranslation("tonstudio")
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<LyricsVersion[]>([])
  const [shown, setShown] = useState<SongLyrics | null>(null)
  const [error, setError] = useState<string | null>(null)
  const failed = (e: unknown) => setError(e instanceof Error ? e.message : String(e))
  useEffect(() => {
    if (!open) return
    let gone = false
    tonstudioApi.lyricsVersions(projectId, songId).then((all) => { if (!gone) { setList(all); setError(null) } }).catch((e: unknown) => { if (!gone) failed(e) })
    return () => { gone = true }
  }, [open, projectId, songId, version])
  if (version === 0) return null
  const old = list.filter((v) => v.version !== version)
  const when = (at: string) => new Date(at).toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short" })
  const pick = (n: number) => (n === 0 ? setShown(null) : void tonstudioApi.lyricsVersion(projectId, songId, n).then((v) => { setShown(v); setError(null) }).catch(failed))
  return (
    <div data-lyrics-versions className="flex flex-col gap-1.5">
      <CockpitButton className="self-start px-1.5 py-0.5" aria-expanded={open} onClick={() => { setOpen(!open); setShown(null) }}>{t("lyrics_versions")}</CockpitButton>
      {open && old.length === 0 && error === null && <p>{t("lyrics_versions_none")}</p>}
      {open && old.length > 0 && (
        <select aria-label={t("lyrics_versions")} value={shown?.version ?? 0} onChange={(e) => pick(Number(e.target.value))} className={`${PICK} self-start`}>
          <option value={0}>{t("lyrics_versions_pick")}</option>
          {old.map((v) => <option key={v.version} value={v.version}>{t("lyrics_version_at", { version: v.version, at: when(v.updated_at) })}</option>)}
        </select>
      )}
      {open && shown && (
        <>
          <pre data-old-lyrics tabIndex={0} aria-label={t("lyrics_version", { version: shown.version })} className="max-h-40 overflow-auto whitespace-pre-wrap rounded-[4px] bg-[rgb(var(--hh-s-tief,13_20_32))] p-2 font-sans text-[#e8eef8]">{shown.text || t("lyrics_empty")}</pre>
          <CockpitButton className="self-start px-1.5 py-0.5" title={t("lyrics_restore_hint")} disabled={saving || conflict !== null} onClick={() => void restoreLyrics(songId, shown.text).then((ok) => { if (ok) setShown(null) })}>{t("lyrics_restore", { version: shown.version })}</CockpitButton>
        </>
      )}
      {error !== null && <p role="alert" className="text-rose-200">{error}</p>}
    </div>
  )
}
