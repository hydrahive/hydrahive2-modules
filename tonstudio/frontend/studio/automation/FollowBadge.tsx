import { useTranslation } from "react-i18next"
import { curveOf, type AutomationOwner } from "../../edit/automation"
import type { AutomationParam } from "../../edit/automationModel"
import { useStudio } from "../store"
import { openCurve } from "./automationStore"

/** Folgt dieser Regler gerade einer Kurve? */
export const useFollows = (owner: AutomationOwner, param: AutomationParam): boolean =>
  useStudio((s) => (s.song && curveOf(s.song, owner, param)?.on) ?? false)

/** Kleines „A“ am Regler, solange er seiner Kurve folgt. Ein Klick öffnet genau diese. `name`: Name des Reglers */
export function FollowBadge({ owner, param, name }: { owner: AutomationOwner; param: AutomationParam; name: string }) {
  const { t } = useTranslation("tonstudio")
  if (!useFollows(owner, param)) return null
  const label = t("automation_follows", { name })
  return (
    <button
      type="button" data-follows={param} aria-label={label} title={label} onClick={() => openCurve(owner, param)}
      className="grid h-4 w-4 shrink-0 place-items-center rounded-[4px] border border-[#69d7ff]/60 bg-[#69d7ff]/20 text-[10px] font-black leading-none text-[#c8f2ff] outline-none hover:border-[#69d7ff] focus-visible:ring-2 focus-visible:ring-[#69d7ff]"
    >A</button>
  )
}
