import { useTranslation } from "react-i18next"
import { pickLower, type LowerTab } from "../studio/lowerStore"
import { select } from "../studio/selection"
import { StudioDialog } from "../studio/StudioDialog"
import { chooseTrack } from "../studio/trackChoice"
import type { Song } from "../types"
import type { EasyPage } from "./EasyStudio"
import { BUTTON, CARD, SOFT } from "./look"
import { rowsOf } from "./parts"

export interface More {
  id: string
  /** Stellt im Profi-Studio gleich das Richtige bereit. */
  prepare?: (song: Song) => void
}
/** Öffnet den Editor mit einem Block, sonst stünde dort nur „kein Block ausgewählt“. */
const edit = (tab: LowerTab, drums: boolean) => (song: Song) => {
  const track = rowsOf(song).find((t) => t.instrument.drums === drums && t.parts.some((p) => !p.mute))
  const part = track?.parts.find((p) => !p.mute)
  if (track && part) { chooseTrack(track.id); select([part.id]) }
  pickLower(tab)
}
const show = (tab: LowerTab) => () => pickLower(tab)
export const MORE = {
  style: [{ id: "beat", prepare: edit("beat", true) }, { id: "open" }],
  parts: [{ id: "notes", prepare: edit("piano", false) }, { id: "record" }, { id: "order" }],
  volume: [{ id: "effects", prepare: show("mixer") }, { id: "curves", prepare: show("automation") }],
  finish: [{ id: "vocals", prepare: show("produce") }, { id: "formats" }, { id: "sheet", prepare: show("score") }],
  pads: [{ id: "launch", prepare: show("launch") }],
} as const satisfies Record<EasyPage, readonly More[]>

/** Alles Seltene an einer Stelle. Jede Zeile führt ins Profi-Studio. */
export function MoreDialog({ page, song, onPick, onClose }: { page: EasyPage; song: Song; onPick: (more: More) => void; onClose: () => void }) {
  const { t } = useTranslation("tonstudio")
  return (
    <StudioDialog title={t("easy_more_title")} onClose={onClose} footer={<button type="button" className={BUTTON} onClick={onClose}>{t("close")}</button>}>
      <p className={`mb-4 text-base ${SOFT}`}>{t("easy_more_about", { title: song.title })}</p>
      <ul className="flex flex-col gap-2">
        {MORE[page].map((more) => (
          <li key={more.id}>
            <button type="button" data-pick={more.id} className={`${CARD} w-full px-4 py-3`} onClick={() => onPick(more)}>
              <b className="block text-lg text-[#e8eef8]">{t(`easy_do_${more.id}`)}</b>
              <span className={`text-base ${SOFT}`}>{t(`easy_do_${more.id}_text`)}</span>
            </button>
          </li>
        ))}
      </ul>
    </StudioDialog>
  )
}
