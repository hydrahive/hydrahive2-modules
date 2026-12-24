import { Brush, Eraser, Grid3x3, KeyboardMusic, Link2, Magnet, MousePointer2, MoveHorizontal, Music4, Pencil, Piano, Scissors, TrendingUp, type LucideIcon } from "lucide-react"
import { useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { ZOOM_STEP } from "../timeline/controller"
import { SNAP_MODES, type SnapMode } from "../timeline/grid"
import { HarmonyPanel } from "./harmony/HarmonyPanel"
import { ArpeggioPanel } from "./input/ArpeggioPanel"
import { StepPanel } from "./input/StepPanel"
import { NoteScope } from "./NoteScope"
import { useNoteSelection } from "./noteSelection"
import type { PianoController } from "./pianoController"
import { QuantizePanel } from "./QuantizePanel"
import type { Roll } from "./roll"
import { LogicalWindow } from "../logical/LogicalWindow"
import { SlotWindow } from "../slots/SlotWindow"
import { ROLL_TOOLS, type RollToolName } from "./rollTool"
import { openWindow, useToolWindow, type ToolWindowName } from "./toolWindows"
import { ToolWindow } from "./ToolWindow"
import { TransformMenu } from "./TransformMenu"

const small = "px-1.5 py-0.5"
const ICONS: Record<RollToolName, LucideIcon> = { select: MousePointer2, pen: Pencil, brush: Brush, erase: Eraser, split: Scissors, glue: Link2, chord: Music4 }

/** Block, Auswahl, Werkzeuge, Raster und Zoom der Pianorolle */
export function PianoTools({ controller, roll }: { controller: PianoController; roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const snap = useSyncExternalStore(controller.subscribe, controller.getSnap)
  const tool = useSyncExternalStore(controller.subscribe, controller.getTool)
  const count = useNoteSelection((s) => s.chosen.size)
  const open = useToolWindow((s) => s.open)
  const window = (own: ToolWindowName) => ({ open: open === own, onOpen: (on: boolean) => openWindow(on ? own : null) })
  const name = roll.pattern.name || t("piano_unnamed")
  return (
    <div data-piano-tools className="flex w-full min-w-0 flex-wrap items-center justify-end gap-x-1.5 gap-y-1">
      {/* Feste Grundbreite: Bräche die Zeile mit der Auswahl um, rutschten die Noten unter der Maus weg. */}
      <div className="mr-2 flex min-w-0 grow basis-20 items-center justify-end gap-2 text-xs">
        <span title={`${roll.track.name || t("track_unnamed")} · ${name}`} className="min-w-0 truncate text-[#9aa7bc]">
          <span aria-hidden className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: roll.color }} />
          {roll.track.name || t("track_unnamed")} · <b className="text-[#e8eef8]">{name}</b>
        </span>
        {roll.others > 0 && <span className="min-w-0 truncate text-[#fbbf24]" title={`${t("piano_shared", { count: roll.others })}. ${t("piano_shared_hint")}`}>{t("piano_shared", { count: roll.others })}</span>}
        <span role="status" className="shrink-0 whitespace-nowrap text-[#c8f2ff]">{count > 0 && t("notes_selected", { count })}</span>
      </div>
      <SlotWindow roll={roll} />
      <div role="group" aria-label={t("piano_tools")} className="mr-2 flex gap-0.5">
        {ROLL_TOOLS.map((name, i) => {
          const Icon = ICONS[name]
          return (
            <CockpitButton
              key={name} className="px-1.5 py-1" tone={tool === name ? "primary" : "default"} aria-pressed={tool === name}
              aria-label={t(`piano_tool_${name}`)} title={`${t(`piano_tool_${name}`)} (${i + 1}): ${t(`piano_tool_hint_${name}`)}`} onClick={() => controller.setTool(name)}
            ><Icon size={13} aria-hidden /></CockpitButton>
          )
        })}
      </div>
      <ToolWindow label={t("quantize")} hint={t("quantize_hint")} icon={<Magnet size={13} aria-hidden />} named title={<NoteScope roll={roll} />} width={640} {...window("quantize")}><QuantizePanel roll={roll} /></ToolWindow>
      <TransformMenu roll={roll} />
      {/* Gehört zur Liste. Offen kommt es mit, damit die Treffer auch hier zu sehen sind. */}
      {open === "logical" && <LogicalWindow roll={roll} />}
      <div className="mr-2 flex gap-0.5">
        <ToolWindow label={t("harmony")} hint={t("harmony_hint")} icon={<Piano size={13} aria-hidden />} title={<NoteScope roll={roll} />} width={640} {...window("harmony")}><HarmonyPanel roll={roll} /></ToolWindow>
        <ToolWindow label={t("arpeggio")} hint={t("arp_hint")} icon={<TrendingUp size={13} aria-hidden />} title={<NoteScope roll={roll} />} width={330} {...window("arpeggio")}><ArpeggioPanel roll={roll} /></ToolWindow>
        <ToolWindow label={t("step_input")} hint={t("step_input_hint")} icon={<KeyboardMusic size={13} aria-hidden />} title={<b className="text-[#e8eef8]">{t("step_input")}</b>} width={330} {...window("step")}><StepPanel controller={controller} roll={roll} /></ToolWindow>
      </div>
      <label title={t("piano_snap_hint")} className="mr-2 flex items-center gap-1 text-xs text-[#9aa7bc]"><Grid3x3 size={13} aria-hidden />
        <select
          aria-label={t("piano_snap")} value={snap} onChange={(e) => controller.setSnap(e.target.value as SnapMode)}
          className="rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-1.5 py-0.5 text-xs text-[#e8eef8]"
        >
          {SNAP_MODES.map((mode) => <option key={mode} value={mode}>{t(`snap_${mode}`)}</option>)}
        </select>
      </label>
      <CockpitButton className={small} aria-label={t("piano_lower_rows")} title={t("piano_lower_rows")} onClick={() => controller.zoomRows(1 / 1.25)}>↕−</CockpitButton>
      <CockpitButton className={small} aria-label={t("piano_higher_rows")} title={t("piano_higher_rows")} onClick={() => controller.zoomRows(1.25)}>↕+</CockpitButton>
      <CockpitButton className={small} aria-label={t("piano_zoom_out")} title={`${t("piano_zoom_out")} (−)`} onClick={() => controller.zoom(1 / ZOOM_STEP)}>−</CockpitButton>
      <CockpitButton className={small} aria-label={t("piano_zoom_in")} title={`${t("piano_zoom_in")} (+). ${t("zoom_hint")}`} onClick={() => controller.zoom(ZOOM_STEP)}>+</CockpitButton>
      <CockpitButton className="px-1.5 py-1" aria-label={t("piano_fit")} title={`${t("piano_fit")} (0)`} onClick={() => controller.fit()}><MoveHorizontal size={13} aria-hidden /></CockpitButton>
    </div>
  )
}
