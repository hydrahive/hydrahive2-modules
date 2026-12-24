import { useState } from "react"
import { useTranslation } from "react-i18next"
import { BLOCK_ACTIONS, possible, type BlockAction } from "../blockActions"
import { canClip, CLIP_ACTIONS, runClipAction, selectedClips } from "../clipActions"
import { runChosen } from "../chosenActions"
import { getAudio, getClip } from "../clipboard"
import { openBeat, openPiano } from "../lowerStore"
import { fitsBeat, isDrumBlock } from "../openEditor"
import { Menu, MenuItem, MenuLine, type Place } from "../Menu"
import { selected } from "../selection"
import { useStudio } from "../store"

/** Wo das Menü aufgeht (Fenster) und wo geteilt würde (Song) */
export interface MenuPlace extends Place {
  tick: number
}

/** Befehle mit derselben Taste wie bei Blöcken */
const KEYS: ReadonlySet<string> = new Set(["cut", "copy", "paste", "split", "glue", "double", "delete"])

/** Kontextmenü der ausgewählten Blöcke */
export function BlockMenu({ place, onClose }: { place: MenuPlace; onClose: () => void }) {
  const { t } = useTranslation("tonstudio")
  const [can] = useState(() => {
    const { song } = useStudio.getState()
    return song ? possible(song, selected(), place.tick) : null
  })
  const [clips] = useState(() => {
    const { song } = useStudio.getState()
    if (!song || selectedClips(song).length === 0) return null
    return new Set(CLIP_ACTIONS.filter((action) => canClip(song, action, place.tick)))
  })
  // Eingefügt wird immer alles, was kopiert ist: Blöcke, Clips oder beides.
  const [paste] = useState(() => getClip() !== null || getAudio().length > 0)
  const [beat] = useState(fitsBeat)
  const [drums] = useState(isDrumBlock)
  const enabled = (action: BlockAction) => can !== null && (action === "paste" ? paste : action === "split" || action === "glue" ? can[action] || !!clips?.has(action) : action === "release" ? can.release : can.any)
  return (
    <Menu place={place} label={t("blocks_menu")} onClose={onClose}>
      {/* Was für beides gilt, steht bei gemischter Auswahl einmal unten und wirkt auf beides. */}
      {clips && CLIP_ACTIONS.filter((action) => !can?.any || !KEYS.has(action)).map((action) => (
        <MenuItem key={`clip ${action}`} shortcut={KEYS.has(action) ? t(`block_key_${action}`) : undefined} disabled={action === "paste" ? !paste : !clips.has(action)} onPick={() => (action === "paste" ? runChosen(action, place.tick) : runClipAction(action, place.tick))}>{t(`clip_do_${action}`)}</MenuItem>
      ))}
      {clips && can?.any && <MenuLine />}
      {(!clips || can?.any) && <>
      <MenuItem disabled={!can?.any} shortcut={beat ? undefined : t("piano_open_key")} onPick={openPiano}>{t("piano_open")}</MenuItem>
      {drums && <MenuItem shortcut={beat ? t("piano_open_key") : undefined} onPick={openBeat}>{t("beat_open")}</MenuItem>}
      <MenuLine />
      {BLOCK_ACTIONS.map((action) => (
        <MenuItem key={action} disabled={!enabled(action)} shortcut={t(`block_key_${action}`)} onPick={() => runChosen(action, place.tick)}>
          {action === "mute" && can?.allMuted ? t("block_unmute") : t(`block_${action}`)}
        </MenuItem>
      ))}
      </>}
    </Menu>
  )
}
