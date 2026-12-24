import { useTranslation } from "react-i18next"
import { ECHO_NOTES, RANGES, returnOf, type AllReturns, type EchoNote, type SendName } from "../../edit/effectModel"
import { applyReturnPreset, resetReturn, setReturn } from "../../edit/effects"
import { Frame, PICK } from "../piano/ToolWindow"
import { useStudio } from "../store"
import type { FieldName, FieldRange } from "./fxFields"
import { returnPreset } from "./fxPresets"
import { DialRow, Line, PresetPick, ResetButton } from "./fxParts"

interface Props {
  send: SendName
  strip: { current: HTMLElement | null }
  onClose: () => void
}
/** Alle Werte von Hall oder Echo. Sie gelten für den ganzen Song. */
export function ReturnWindow({ send, strip, onClose }: Props) {
  const { t } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const own = useStudio((s) => s.song?.returns?.[send])
  const used = useStudio((s) => [...(s.song?.tracks ?? []), ...(s.song?.groups ?? [])].some((x) => (x.sends?.[send] ?? 0) > 0))
  const value = own ?? returnOf(undefined, send)
  const values: Record<string, unknown> = { ...value }
  const echo = send === "echo" ? value as AllReturns["echo"] : null
  const name = t(`fx_${send}`)
  const turn = (field: string, next: unknown) => change("fx_return_value", (s) => setReturn(s, send, { [field]: next }), `fx_return ${send} ${field}`)
  return (
    <Frame label={t("fx_return_window", { name })} title={<p className="min-w-0 truncate text-sm font-black text-[#e8eef8]">{t("fx_return_window", { name })}</p>} width={330} beside anchor={strip} onClose={onClose}>
      <div className="mb-1.5 flex items-center gap-1.5">
        <PresetPick of={send} name={name} value={returnPreset(send, value as never)} className="flex-1" onPick={(id) => change("fx_return_preset", (s) => applyReturnPreset(s, send, id as never))} />
        <ResetButton name={name} disabled={!own} onClick={() => change("fx_return_reset", (s) => resetReturn(s, send))} />
      </div>
      {echo && (
        <Line label={t("fx_field_note")}>
          <select data-note aria-label={`${name}: ${t("fx_field_note")}`} value={echo.note} onChange={(e) => turn("note", e.target.value)} className={`${PICK} col-span-2`}>
            {(Object.keys(ECHO_NOTES) as EchoNote[]).map((note) => <option key={note} value={note}>{t(`fx_note_${note}`)}</option>)}
          </select>
        </Line>
      )}
      {(Object.entries(RANGES[send]) as [FieldName, FieldRange][]).map(([field, range]) => {
        const label = field === "gain_db" ? t("fx_field_return") : t(`fx_field_${field}`)
        const now = values[field] as number
        return <DialRow key={field} label={label} name={`${name}: ${label}`} field={field} range={range} value={now} off={field === "gain_db" ? t("gain_off") : undefined} onChange={(next) => { if (next !== now) turn(field, next) }} />
      })}
      {echo && (
        <label className="mt-1 flex min-h-6 cursor-pointer items-center gap-2" title={t("fx_ping_pong_hint")}>
          <input type="checkbox" checked={echo.ping_pong} onChange={(e) => turn("ping_pong", e.target.checked)} className="accent-[#69d7ff]" />{t("fx_ping_pong")}
        </label>
      )}
      {!used && <p data-unused className="mt-2 text-[#e8eef8]">{t("fx_return_unused", { name })}</p>}
    </Frame>
  )
}
