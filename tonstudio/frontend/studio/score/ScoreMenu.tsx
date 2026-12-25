import { FileDown } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { SongScore } from "../../score/songScore"
import { rowName } from "../beat/drumNames"
import { download, scoreFileName } from "../facts"
import { Menu, MenuItem, type Place } from "../Menu"
import { StudioDialog } from "../StudioDialog"
import { PrintDialog } from "./PrintDialog"

interface Props {
  /** Schreibt das Gezeigte neu, ohne den leeren Takt des Stifts. `null`: Es gibt nichts zu sichern. */
  fresh: () => SongScore | null
  /** Spur oder „Ganze Partitur“ */
  name: string
  /** Name der Spur für den Dateinamen, `null`: alle */
  trackName: string | null
  disabled: boolean
}

/** Knopf mit Menü: das Notenblatt als Datei sichern oder drucken */
export function ScoreMenu({ fresh, name, trackName, disabled }: Props) {
  const { t, i18n } = useTranslation("tonstudio")
  const button = useRef<HTMLSpanElement>(null)
  const [place, setPlace] = useState<Place | null>(null)
  const [asked, setAsked] = useState<SongScore | null>(null)
  const [printing, setPrinting] = useState<SongScore | null>(null)
  const open = place !== null || asked !== null || printing !== null, was = useRef(false)

  // Erst wenn Menü und Dialoge zu sind, kommt der Fokus zurück. Vorher holte er sich ihn aus dem gerade geöffneten Dialog.
  useEffect(() => {
    if (was.current && !open) button.current?.querySelector("button")?.focus()
    was.current = open
  }, [open])

  function save(score: SongScore) {
    const text = score.file({
      software: "HydraHive Tonstudio", date: new Date().toLocaleDateString("sv"), copyright: score.song.score.copyright, drumName: (pitch) => rowName(pitch, true, i18n.language),
    })
    download(text, scoreFileName(score.song.title, trackName ?? undefined), "application/vnd.recordare.musicxml+xml")
  }
  function pick(what: "save" | "print") {
    const score = fresh()
    if (!score) return
    if (what === "print") setPrinting(score)
    else if (score.cut) setAsked(score)
    else save(score)
  }
  return (
    <span ref={button} className="flex">
      <CockpitButton
        className="px-1.5 py-1" disabled={disabled} aria-haspopup="menu" aria-expanded={place !== null} aria-label={t("score_output")} title={t("score_output")}
        onClick={(e) => { const box = e.currentTarget.getBoundingClientRect(); setPlace({ x: box.left, y: box.bottom + 4 }) }}
      ><FileDown size={13} aria-hidden /></CockpitButton>
      {place && (
        <Menu place={place} label={t("score_output")} onClose={() => setPlace(null)}>
          <MenuItem onPick={() => pick("save")}>{t("score_save")}</MenuItem>
          <MenuItem onPick={() => pick("print")}>{t("score_print")}</MenuItem>
        </Menu>
      )}
      {asked && (
        <StudioDialog
          title={t("score_save")} onClose={() => setAsked(null)}
          footer={<CockpitButton tone="primary" onClick={() => { save(asked); setAsked(null) }}>{t("score_save_anyway")}</CockpitButton>}
        ><p className="text-sm">{t("score_cut_file", { bars: asked.bars.length.toLocaleString(i18n.language) })}</p></StudioDialog>
      )}
      {printing && <PrintDialog score={printing} name={name} onClose={() => setPrinting(null)} />}
    </span>
  )
}
