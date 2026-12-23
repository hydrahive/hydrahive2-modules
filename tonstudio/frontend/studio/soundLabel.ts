import { useTranslation } from "react-i18next"
import type { Track } from "../types"
import { builtinLabel, findSound, gmLabel } from "./soundNames"
import { BUILTIN, isMissing, useSounds } from "./soundStore"

/** Klang einer Spur in Worten. `missing`: Seine Klangbank gibt es im Projekt nicht (mehr). */
export function useSoundLabel(track: Track): { text: string; missing: boolean } {
  const { t, i18n } = useTranslation("tonstudio")
  const instrument = track.kind === "midi" ? track.instrument : null
  const presets = useSounds((s) => (instrument ? s.presets[instrument.soundfont] : undefined))
  const missing = useSounds((s) => instrument !== null && isMissing(s.banks, instrument.soundfont))
  const bankName = useSounds((s) => s.banks?.find((b) => b.id === instrument?.soundfont)?.name)
  const text = () => {
    if (!instrument) return t("sound_audio")
    if (missing) return t("sound_missing")
    const { soundfont, program, drums } = instrument
    const found = findSound(presets, instrument)
    if (soundfont !== BUILTIN) return `${found?.name || t("sound_program", { program: program + 1 })} · ${bankName ?? t("bank_own")}`
    if (drums) return found ? `${t("sound_drums")}: ${builtinLabel(found, i18n.language)}` : t("sound_drums")
    return found ? builtinLabel(found, i18n.language) : gmLabel(program, i18n.language)
  }
  return { text: text(), missing }
}
