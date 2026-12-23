import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { ARPEGGIO_MODES, arpeggiateNotes, type ArpeggioMode } from "../../../edit/arpeggio"
import { Slider } from "../../Slider"
import { gridTicks, runNotes, type GridKind, type NoteValue } from "../noteCommands"
import type { Roll } from "../roll"
import { GridPick, PICK, Row, useKept } from "../ToolWindow"

const START = { mode: "up" as ArpeggioMode, value: "1/16" as NoteValue, kind: "straight" as GridKind, gate: 90, octaves: 1 }
const RANGE = [1, 2, 3, 4]

/** Inhalt des Fensters „Arpeggiator“. Bei „zufällig“ würfelt jeder Klick neu. */
export function ArpeggioPanel({ roll }: { roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const [v, onChange] = useKept("arpeggio", START)
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Row label={t("arp_mode")}>
        <select aria-label={t("arp_mode")} value={v.mode} onChange={(e) => onChange({ mode: e.target.value as ArpeggioMode })} className={PICK}>
          {ARPEGGIO_MODES.map((mode) => <option key={mode} value={mode}>{t(`arp_mode_${mode}`)}</option>)}
        </select>
      </Row>
      <Row label={t("step_length")}><GridPick value={v} onChange={onChange} /></Row>
      <Row label={t("arp_gate")}>
        <Slider
          label={t("arp_gate")} value={v.gate} min={5} max={100} step={5} reset={START.gate} spoken={`${v.gate} %`} shown={`${v.gate} %`}
          hint={`${t("arp_gate_hint")} ${t("slider_reset")}`} className="w-28" onChange={(gate) => onChange({ gate })}
        />
      </Row>
      <Row label={t("arp_octaves")}>
        <select aria-label={t("arp_octaves")} value={v.octaves} onChange={(e) => onChange({ octaves: Number(e.target.value) })} className={PICK}>
          {RANGE.map((n) => <option key={n}>{n}</option>)}
        </select>
      </Row>
      <CockpitButton
        tone="primary" disabled={roll.pattern.notes.length === 0} title={t("arp_hint")}
        onClick={() => {
          const seed = Math.floor(Math.random() * 2 ** 31)
          runNotes("note_arpeggio", roll, (p, chosen) => arpeggiateNotes(p, chosen, { mode: v.mode, step: gridTicks(v), gate: v.gate / 100, octaves: v.octaves, seed }))
        }}
      >{t("arp_apply")}</CockpitButton>
    </div>
  )
}
