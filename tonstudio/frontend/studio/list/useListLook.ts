import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { NAMED_LANES } from "../piano/lanes/laneModel"
import type { Roll } from "../piano/roll"
import { BUILTIN } from "../soundStore"
import type { ListLook } from "./listText"

/** Wie die Ereignisse dieses Blocks in Worten heißen */
export function useListLook(roll: Roll): ListLook {
  const { t, i18n } = useTranslation("tonstudio")
  const { drums, soundfont } = roll.track.instrument, { language } = i18n
  return useMemo((): ListLook => ({
    bars: roll.bars, drums, builtin: soundfont === BUILTIN, language, kind: (kind) => t(`list_kind_${kind}`),
    controller: (n) => ((NAMED_LANES as readonly string[]).includes(`cc${n}`) ? t(`lane_name_cc${n}`) : t("list_controller")),
  }), [roll.bars, drums, soundfont, language, t])
}
