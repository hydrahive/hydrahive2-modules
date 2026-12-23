import { Drum } from "lucide-react"
import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { fillWithBeat, placeBeat } from "../../beats/placeBeat"
import { startBeats, type StartBeat } from "../../beats/startBeats"
import { barAt } from "../../core/bars"
import { fill, variation } from "../../edit/beat"
import { editSong } from "../blockActions"
import { Menu, MenuItem, MenuLine, MenuTitle, type Place } from "../Menu"
import { runNotes } from "../piano/noteCommands"
import type { Roll } from "../piano/roll"
import { useStudio } from "../store"

/** So stark weicht eine Variante ab, siehe `variation` */
const AMOUNT = 0.5
const dice = () => Math.floor(Math.random() * 2 ** 31)

/** Knopf und Menü „Beats“: fertige Beats, Variante und Füller. Jede Wahl ist ein Schritt im Verlauf. */
export function BeatMenu({ roll }: { roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const signatures = useStudio((s) => s.song?.signature_map)
  const [place, setPlace] = useState<Place | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const { drums } = roll.track.instrument
  const { num, den } = barAt(signatures ?? [], roll.part.tick_start).signature
  const fits = (b: StartBeat) => b.num / b.den === num / den || (b.num === 2 && b.den === 4 && num === 4 && den === 4)
  const item = (b: StartBeat) => (
    <MenuItem key={b.id} shortcut={`${b.num}/${b.den} · ${t("beat_bpm", { bpm: b.bpm })}`} onPick={() => {
      const { id } = b
      editSong("beat_start", (s) => (roll.loose ? fillWithBeat(s, roll.part.pattern_id, id, t(`startbeat_${id}`)) : placeBeat(s, roll.part.id, id, t(`startbeat_${id}`))))
    }}>{t(`startbeat_${b.id}`)}</MenuItem>
  )
  const others = startBeats.filter((b) => !fits(b))
  return (
    <>
      <CockpitButton
        ref={button} className="px-2 py-0.5" disabled={!drums} aria-haspopup="menu" aria-expanded={place !== null} title={drums ? t("beat_menu_hint") : t("beat_menu_drums")}
        onClick={(e) => {
          const { left, bottom } = e.currentTarget.getBoundingClientRect()
          setPlace({ x: left, y: bottom + 4 })
        }}
      ><span className="flex items-center gap-1"><Drum size={13} aria-hidden />{t("beat_menu")}</span></CockpitButton>
      {place && (
        <Menu place={place} label={t("beat_menu")} onClose={() => { setPlace(null); button.current?.focus() }}>
          <MenuItem disabled={roll.pattern.notes.length === 0} onPick={() => runNotes("beat_variation", roll, (p) => variation({ ...p, kind: "drums" }, dice(), AMOUNT), true)}>{t("beat_variation")}</MenuItem>
          <MenuItem onPick={() => runNotes("beat_fill", roll, (p) => fill({ ...p, kind: "drums" }, dice()), true)}>{t("beat_fill")}</MenuItem>
          <MenuLine />
          <MenuTitle>{t("beat_start_title")}</MenuTitle>
          {startBeats.filter(fits).map(item)}
          {others.length > 0 && <MenuTitle>{t("beat_start_other")}</MenuTitle>}
          {others.map(item)}
        </Menu>
      )}
    </>
  )
}
