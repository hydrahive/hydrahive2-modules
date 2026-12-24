import { MousePointer2, Pencil, SquareDashedMousePointer, Trash2, type LucideIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { curveOf, curvesOf, type AutomationOwner } from "../../edit/automation"
import type { AutomationParam } from "../../edit/automationModel"
import type { Song } from "../../types"
import { PICK } from "../piano/ToolWindow"
import { dropCurve, switchTo, type CurveSpot } from "./automationActions"
import { CURVE_TOOLS, ownerKey, pickOwner, pickParam, pickTool, useAutomation, type CurveToolName } from "./automationStore"
import { groupsOf } from "./paramModel"
import type { ParamText } from "./useParamText"

const ICONS: Record<CurveToolName, LucideIcon> = { points: MousePointer2, pen: Pencil, frame: SquareDashedMousePointer }
/** Steht in den Auswahllisten vor allem, was eine Kurve hat. */
const MARK = "● "

/** Kopfzeile: Kanalzug, Regler, Schalter, Entfernen und Werkzeuge */
export function AutomationTools({ song, spot, text }: { song: Song; spot: CurveSpot; text: ParamText }) {
  const { t } = useTranslation("tonstudio")
  const tool = useAutomation((s) => s.tool)
  const { owner, param } = spot
  const curve = curveOf(song, owner, param)
  const curves = curvesOf(song, owner)
  const owners: AutomationOwner[] = [
    ...song.tracks.map(({ id }) => ({ kind: "track" as const, id })), ...(song.groups ?? []).map(({ id }) => ({ kind: "group" as const, id })), { kind: "master" },
  ]
  const option = (o: AutomationOwner, name: string) => <option key={ownerKey(o)} value={ownerKey(o)}>{curvesOf(song, o).length > 0 ? MARK : ""}{name}</option>
  return (
    <div className="flex w-full min-w-0 flex-wrap items-center justify-end gap-x-1.5 gap-y-1">
      <select
        data-owner aria-label={t("automation_owner")} title={t("automation_owner")} value={ownerKey(owner)} className={`${PICK} max-w-40`}
        onChange={(e) => pickOwner(owners.find((o) => ownerKey(o) === e.target.value)!)}
      >
        {song.tracks.length > 0 && <optgroup label={t("tracks")}>{song.tracks.map((x) => option({ kind: "track", id: x.id }, x.name || t("track_unnamed")))}</optgroup>}
        {song.groups && song.groups.length > 0 && <optgroup label={t("automation_groups")}>{song.groups.map((g) => option({ kind: "group", id: g.id }, g.name || t("group_unnamed")))}</optgroup>}
        {option({ kind: "master" }, t("mixer_master"))}
      </select>
      <select data-param aria-label={t("automation_param")} title={t("automation_param")} value={param} className={`${PICK} max-w-56`} onChange={(e) => pickParam(e.target.value as AutomationParam)}>
        {curves.length > 0 && (
          <optgroup label={t("automation_with")}>
            {curves.map((c) => <option key={c.param} value={c.param}>{MARK}{text.name(c.param)}{c.on ? "" : ` (${t("gain_off")})`}</option>)}
          </optgroup>
        )}
        {owner.kind === "master"
          ? !curve && <option value="gain_db">{text.name("gain_db")}</option>
          : groupsOf(new Set(curves.map((c) => c.param))).map(({ of: name, params }) => (
            <optgroup key={name} label={name === "strip" ? t("automation_strip") : name === "sends" ? t("fx_sends") : t(`fx_${name}`)}>
              {params.map((p) => <option key={p} value={p}>{text.name(p)}</option>)}
            </optgroup>
          ))}
      </select>
      {/* Gesperrt nur für die Bedienung: Sonst verlöre der Knopf nach dem Klick den Fokus, und Entf träfe die Blöcke im Song. */}
      <CockpitButton
        data-curve-on className="px-2 py-0.5 aria-disabled:opacity-40" tone={curve?.on ? "primary" : "default"} role="switch" aria-checked={curve?.on ?? false} aria-disabled={!curve}
        title={t("automation_on_hint")} onClick={() => { if (curve) switchTo(spot, !curve.on) }}
      >{curve && !curve.on ? t("automation_off") : t("automation_on")}</CockpitButton>
      <CockpitButton data-curve-remove className="px-1.5 py-1 aria-disabled:opacity-40" aria-disabled={!curve} aria-label={t("automation_remove")} title={t("automation_remove_hint")} onClick={() => { if (curve) dropCurve(spot) }}>
        <Trash2 size={13} aria-hidden />
      </CockpitButton>
      <div role="group" aria-label={t("piano_tools")} className="ml-2 flex gap-0.5">
        {CURVE_TOOLS.map((name, i) => {
          const Icon = ICONS[name]
          const label = t(`automation_tool_${name}`)
          return (
            <CockpitButton
              key={name} data-tool={name} className="px-1.5 py-1" tone={tool === name ? "primary" : "default"} aria-pressed={tool === name} aria-label={label}
              title={`${label} (${i + 1}): ${t(`automation_tool_hint_${name}`)}`} onClick={() => pickTool(name)}
            ><Icon size={13} aria-hidden /></CockpitButton>
          )
        })}
      </div>
    </div>
  )
}
