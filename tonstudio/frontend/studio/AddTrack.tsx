import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { newTrack } from "./trackActions"

/** Legt eine leere Spur am Ende der Liste an und holt sie ins Bild. */
export function AddTrack() {
  const { t } = useTranslation("tonstudio")
  const add = (kind: "midi" | "drums" | "audio", name: string) => {
    const id = newTrack(kind, name)
    // Erst nach dem Zeichnen gibt es die Zeile
    if (id) requestAnimationFrame(() => document.querySelector(`[data-item="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" }))
  }
  return (
    <div role="group" aria-label={t("track_add")} className="mr-2 flex gap-1">
      <CockpitButton className="px-2 py-0.5" title={t("track_add_midi_hint")} onClick={() => add("midi", t("track_new_midi"))}>+ {t("track_add_midi")}</CockpitButton>
      <CockpitButton className="px-2 py-0.5" title={t("track_add_audio_hint")} onClick={() => add("audio", t("track_new_audio"))}>+ {t("track_add_audio")}</CockpitButton>
      <CockpitButton className="px-2 py-0.5" title={t("track_add_drums_hint")} onClick={() => add("drums", t("track_new_drums"))}>+ {t("track_add_drums")}</CockpitButton>
    </div>
  )
}
