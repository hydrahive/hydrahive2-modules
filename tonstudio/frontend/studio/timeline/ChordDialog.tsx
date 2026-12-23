import { useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { usePlayer } from "../player"
import { StudioDialog } from "../StudioDialog"
import { findChords } from "../stripActions"

const row = "flex items-center gap-2 text-sm text-[#e8eef8]"

/** Akkorde aus den Noten erkennen: wie fein, wo, und ob vorhandene ersetzt werden. */
export function ChordDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("tonstudio")
  const loop = usePlayer((s) => s.loop)
  const [per, setPer] = useState<"bar" | "half">("bar")
  const [inLoop, setInLoop] = useState(loop !== null)
  const [overwrite, setOverwrite] = useState(false)
  const find = () => {
    onClose()
    findChords({ per, overwrite, ...(inLoop && loop ? { from: loop.from, to: loop.to } : {}) })
  }
  return (
    <StudioDialog
      title={t("chords_detect")} onClose={onClose}
      footer={<><CockpitButton onClick={onClose}>{t("cancel")}</CockpitButton><CockpitButton tone="primary" onClick={find}>{t("chords_find")}</CockpitButton></>}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-[#9aa7bc]">{t("chords_about")}</p>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-xs text-[#9aa7bc]">{t("chords_per")}</legend>
          <label className={row}><input type="radio" name="per" checked={per === "bar"} onChange={() => setPer("bar")} />{t("chords_per_bar")}</label>
          <label className={row}><input type="radio" name="per" checked={per === "half"} onChange={() => setPer("half")} />{t("chords_per_half")}</label>
        </fieldset>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-xs text-[#9aa7bc]">{t("chords_where")}</legend>
          <label className={row}><input type="radio" name="where" checked={!inLoop} onChange={() => setInLoop(false)} />{t("chords_song")}</label>
          <label className={`${row} ${loop ? "" : "opacity-50"}`}>
            <input type="radio" name="where" disabled={!loop} checked={inLoop} onChange={() => setInLoop(true)} />{t("chords_loop")}
          </label>
        </fieldset>
        <label className={row}><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />{t("chords_overwrite")}</label>
      </div>
    </StudioDialog>
  )
}
