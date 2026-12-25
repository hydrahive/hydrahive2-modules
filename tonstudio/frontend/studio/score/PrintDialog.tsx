import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { PAPERS, type PaperName } from "../../score/printPages"
import type { SongScore } from "../../score/songScore"
import { recall, remember } from "../memory"
import { PICK } from "../piano/ToolWindow"
import { StudioDialog } from "../StudioDialog"
import { loadOsmd } from "./osmd"
import { PrintJob } from "./printJob"

const NAMES = Object.keys(PAPERS) as PaperName[]

/** Papier wählen, Seiten vorbereiten, Druckdialog des Browsers öffnen. `name`: Spur oder „Ganze Partitur“ */
export function PrintDialog({ score, name, onClose }: { score: SongScore; name: string; onClose: () => void }) {
  const { t, i18n } = useTranslation("tonstudio")
  const [paper, setPaper] = useState<PaperName>(() => NAMES.find((n) => n === recall("score-paper")) ?? "a4")
  /** Anteil beim Vorbereiten, `null`: läuft nicht */
  const [share, setShare] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const job = useRef<PrintJob | null>(null)
  /** Auch während die Notenbibliothek lädt, kann der Dialog zugehen. Dann darf nichts mehr entstehen. */
  const closed = useRef(false)
  /** Hört auf das Ende des Druckens, nur solange dieser Dialog offen ist */
  const printed = useRef<AbortController | null>(null)
  const title = score.song.title || t("score_untitled")

  // Schließen und Abbrechen räumen die Druckansicht weg, auch mitten im Zeichnen.
  useEffect(() => {
    closed.current = false
    return () => {
      closed.current = true
      job.current?.stop()
      job.current = null
      printed.current?.abort()
    }
  }, [])

  async function print() {
    setFailed(false)
    setShare(0)
    let mine: PrintJob | null = null
    try {
      const draw = await loadOsmd()
      if (closed.current) return
      mine = job.current = new PrintJob(score, draw, PAPERS[paper], { title, subtitle: name, broken: (from, to) => t("score_broken", { from, to }) })
      const ready = await mine.prepare(setShare)
      if (!ready || job.current !== mine) return
      // Safari druckt im Hintergrund weiter: Weg darf die Ansicht erst, wenn der Browser fertig ist.
      printed.current = new AbortController()
      window.addEventListener("afterprint", onClose, { once: true, signal: printed.current.signal })
      window.print()
    } catch {
      mine?.stop()
      if (closed.current) return
      job.current = null
      setFailed(true)
      setShare(null)
    }
  }
  return (
    <StudioDialog
      title={t("score_print")} onClose={onClose}
      footer={<>
        <CockpitButton onClick={onClose}>{t("cancel")}</CockpitButton>
        <CockpitButton tone="primary" disabled={share !== null} onClick={() => void print()}>{t("score_print_go")}</CockpitButton>
      </>}
    >
      <div data-print-dialog className="flex flex-col gap-3 text-sm">
        <p className="min-w-0 break-words"><b>{title}</b> · {name}</p>
        <label className="flex items-center gap-2">{t("score_paper")}
          <select value={paper} disabled={share !== null} className={PICK} onChange={({ target }) => { setPaper(target.value as PaperName); remember("score-paper", target.value) }}>
            {NAMES.map((n) => <option key={n} value={n}>{t(`score_paper_${n}`)}</option>)}
          </select>
        </label>
        {score.cut && <p className="text-[#fbbf24]">{t("score_cut_file", { bars: score.bars.length.toLocaleString(i18n.language) })}</p>}
        <p className="text-[#9aa7bc]">{t("score_print_hint")}</p>
        {share !== null && (
          <div className="flex items-center gap-2">
            <progress aria-label={t("score_print_busy")} max={1} value={share} className="h-2 grow" />
            <span className="tabular-nums">{Math.round(share * 100)} %</span>
          </div>
        )}
        {failed && <p role="alert" className="text-rose-200">{t("score_print_failed")}</p>}
      </div>
    </StudioDialog>
  )
}
