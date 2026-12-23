import { WandSparkles } from "lucide-react"
import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { Menu, MenuItem, MenuLine, MenuTitle, type Place } from "../Menu"
import { countDoubles, dropDoubles, NOTE_VALUES, sameLength, transform, TRANSFORMS, type NoteValue } from "./noteCommands"
import { useNoteSelection } from "./noteSelection"
import { NoteScope } from "./NoteScope"
import type { Roll } from "./roll"
import { WideName } from "./ToolWindow"

/** Knopf und Menü „Umformen“: Tonhöhe, Richtung, Längen, Doppelte */
export function TransformMenu({ roll }: { roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const [place, setPlace] = useState<Place | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const close = () => {
    setPlace(null)
    button.current?.focus()         // Die Tasten der Pianorolle gelten auch hier, Entf trifft also weiter die Noten
  }
  return (
    <>
      <CockpitButton
        ref={button} className="px-1.5 py-1" disabled={roll.pattern.notes.length === 0} aria-haspopup="menu" aria-expanded={place !== null} aria-label={t("transform")} title={`${t("transform")}: ${t("transform_hint")}`}
        onClick={(e) => {
          const { left, bottom } = e.currentTarget.getBoundingClientRect()
          setPlace({ x: left, y: bottom + 4 })
        }}
      ><span className="flex items-center"><WandSparkles size={13} aria-hidden /><WideName>{t("transform")}</WideName></span></CockpitButton>
      {place && <Items roll={roll} place={place} onClose={close} />}
    </>
  )
}

function Items({ roll, place, onClose }: { roll: Roll; place: Place; onClose: () => void }) {
  const { t } = useTranslation("tonstudio")
  const doubles = countDoubles(roll.pattern, useNoteSelection((s) => s.chosen))
  return (
    <Menu place={place} label={t("transform")} onClose={onClose}>
      <MenuTitle><NoteScope roll={roll} /></MenuTitle>
      <MenuLine />
      {TRANSFORMS.map((what) => <MenuItem key={what} onPick={() => transform(roll, what)}>{t(`transform_${what}`)}</MenuItem>)}
      <MenuLine />
      <MenuTitle>{t("lengths")}</MenuTitle>
      <MenuItem onPick={() => sameLength(roll, "first")}>{t("lengths_first")}</MenuItem>
      <div role="group" aria-label={t("lengths")} className="grid grid-cols-4">
        {(Object.keys(NOTE_VALUES) as NoteValue[]).map((value) => <MenuItem key={value} onPick={() => sameLength(roll, value)}>{value}</MenuItem>)}
      </div>
      <MenuLine />
      <MenuItem disabled={doubles === 0} onPick={() => dropDoubles(roll)}>{t("doubles_remove", { count: doubles })}</MenuItem>
    </Menu>
  )
}
