import { useTranslation } from "react-i18next"
import type { Section } from "../types"
import { Menu, MenuItem, MenuLine, MenuTitle, type Place } from "./Menu"
import { kindSection, SECTION_KINDS, type SectionAction } from "./sectionActions"

interface Props {
  section: Section
  index: number
  count: number
  place: Place
  onClose: () => void
  onRename: () => void
  onAction: (action: SectionAction) => void
}

/** Menü eines Abschnitts. „Nur Markierung löschen“ und „mit Inhalt löschen“ stehen getrennt, je mit ihrer Folge. */
export function SectionMenu({ section, index, count, place, onClose, onRename, onAction }: Props) {
  const { t } = useTranslation("tonstudio")
  const item = (action: SectionAction, disabled = false) => (
    <MenuItem disabled={disabled} shortcut={t(`section_key_${action}`)} onPick={() => onAction(action)}>{t(`section_${action}`)}</MenuItem>
  )
  return (
    <Menu place={place} label={t("section_menu", { name: section.name || t(`kind_${section.kind}`) })} onClose={onClose}>
      <MenuItem shortcut="F2" onPick={onRename}>{t("section_rename")}</MenuItem>
      {item("earlier", index === 0)}
      {item("later", index === count - 1)}
      {item("double")}
      <MenuLine />
      <MenuTitle>{t("section_kind")}</MenuTitle>
      <div role="group" aria-label={t("section_kind")} className="grid grid-cols-2">
        {SECTION_KINDS.map((kind) => (
          <MenuItem key={kind} checked={section.kind === kind} onPick={() => kindSection(section.id, kind)}>{t(`kind_${kind}`)}</MenuItem>
        ))}
      </div>
      <MenuLine />
      <MenuTitle>{t("section_marker_about")}</MenuTitle>
      {item("marker")}
      <MenuTitle>{t("section_delete_about")}</MenuTitle>
      <MenuItem danger shortcut={t("section_key_delete")} onPick={() => onAction("delete")}>{t("section_delete")}</MenuItem>
    </Menu>
  )
}
