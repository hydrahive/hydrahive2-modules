import { Eye, Lock, Users } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { Visibility } from "./types"

interface Props {
  value: Visibility
  onChange: (v: Visibility) => void
}

const OPTIONS = [
  { id: "all", icon: Eye },
  { id: "participants", icon: Users },
  { id: "private", icon: Lock },
] as const

/** Drei Knöpfe „Alle / Nur Beteiligte / Privat“, darunter die Kurzerklärung der Wahl. */
export function VisibilityPicker({ value, onChange }: Props) {
  const { t } = useTranslation("familie")
  return (
    <div className="space-y-1.5">
      <div className="flex overflow-hidden rounded-[4px] border border-s-rand bg-s-innen" role="group" aria-label={t("dialog.visibility")}>
        {OPTIONS.map(({ id, icon: Icon }) => (
          <button
            key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
            className={`flex flex-1 items-center justify-center gap-1.5 px-2 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]/45 ${
              value === id ? "bg-[#163248] text-[#c8f2ff]" : "text-[#9aa7bc] hover:bg-s-hebung hover:text-[#e8eef8]"}`}
          >
            <Icon size={13} />{t(`visibility.${id}`)}
          </button>
        ))}
      </div>
      <p className="text-[11px] leading-relaxed text-[#9aa7bc]">{t(`visibility.${value}Hint`)}</p>
    </div>
  )
}
