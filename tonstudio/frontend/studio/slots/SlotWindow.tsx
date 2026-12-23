import { LayoutGrid } from "lucide-react"
import { useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { SLOTS } from "../../edit/limits"
import type { Roll } from "../piano/roll"
import { openWindow, useToolWindow } from "../piano/toolWindows"
import { PICK, ToolWindow, useKept } from "../piano/ToolWindow"
import { useStudio } from "../store"
import { LiveSwitch } from "./LiveSwitch"
import { copySlotOf, emptySlot, fillSlotOf, freeSlot, keepOnSlot, openSlot, placeChain, varySlotOf } from "./slotActions"

const small = "px-2 py-1"

/** Knopf und Fenster „Patterns A–H“ der gezeigten Spur, gleich in Pianorolle und Beatcomputer */
export function SlotWindow({ roll }: { roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const open = useToolWindow((s) => s.open === "slots")
  return (
    <ToolWindow
      label={t("slots")} hint={t("slots_hint")} width={380} open={open} onOpen={(on) => openWindow(on ? "slots" : null)}
      icon={<><LayoutGrid size={13} aria-hidden className="mr-1 hidden min-[1600px]:block" /><span aria-hidden>{roll.slot ?? "A–H"}</span></>}
      title={<p className="min-w-0 truncate font-black text-[#e8eef8]">{t("slots_of", { name: roll.track.name || t("track_unnamed") })}</p>}
    ><SlotPanel roll={roll} /></ToolWindow>
  )
}

function SlotPanel({ roll }: { roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const patterns = useStudio((s) => s.song?.patterns)
  const [{ chain }, keep] = useKept("slots", { chain: "" })
  const { track, pattern, slot: shown } = roll
  const { drums } = track.instrument
  const free = freeSlot(track)
  const target = free ? t("slot_target", { slot: free }) : t("slots_full")
  const empty = pattern.notes.length === 0
  const box = useRef<HTMLDivElement>(null)
  // „Merken“ und „Leeren“ verschwinden nach dem Klick und nähmen den Fokus mit. Esc träfe dann das Fenster nicht mehr.
  useEffect(() => {
    if (document.activeElement === document.body) box.current!.closest<HTMLElement>("[role=dialog]")?.focus({ preventScroll: true })
  }, [shown])
  return (
    <div ref={box} className="flex flex-col gap-3">
      <div role="group" aria-label={t("slots")} className="grid grid-cols-4 gap-1">
        {SLOTS.map((slot) => {
          const id = track.slots?.[slot]
          const found = id === undefined ? undefined : patterns?.[id]
          const name = found && (found.name || t("piano_unnamed"))
          const label = found ? t("slot_open", { slot, name }) : t("slot_new", { slot })
          const on = found !== undefined && slot === shown
          return (
            <button
              key={slot} type="button" data-slot={slot} data-filled={found !== undefined || undefined} aria-pressed={on} aria-label={label} title={label} onClick={() => openSlot(track, slot)}
              className={`flex h-11 min-w-0 flex-col items-center justify-center rounded-[4px] border px-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff] ${on
                ? "border-[#69d7ff] bg-[#163248] text-[#c8f2ff]" : found ? "border-[rgb(var(--hh-s-rand-hover,70_97_127))] bg-[rgb(var(--hh-s-innen,17_24_39))] text-[#e8eef8] hover:border-[#69d7ff]/70"
                  : "border-dashed border-[rgb(var(--hh-s-rand,42_54_75))] text-[#9aa7bc] hover:text-[#e8eef8]"}`}
            >
              <b className="text-sm leading-4">{slot}</b>
              <span className="w-full truncate text-center text-[10px] leading-3">{name ?? t("slot_empty_name")}</span>
            </button>
          )
        })}
      </div>
      <div role="group" aria-label={t("slot_shown")} className="flex flex-col gap-1.5">
        <p className="truncate"><b className="text-[#e8eef8]">{t("slot_shown")}</b> {pattern.name || t("piano_unnamed")}{shown ? ` (${shown})` : ""}</p>
        <div className="flex flex-wrap gap-1">
          {!shown && <CockpitButton className={small} tone="primary" disabled={!free} title={`${t("slot_keep_hint")} ${target}`} onClick={() => keepOnSlot(roll)}>{free ? t("slot_keep", { slot: free }) : t("slots_full")}</CockpitButton>}
          <CockpitButton className={small} disabled={!free} title={target} onClick={() => copySlotOf(roll)}>{t("slot_copy")}</CockpitButton>
          <CockpitButton className={small} disabled={!free || !drums || empty} title={drums ? target : t("slot_drums")} onClick={() => varySlotOf(roll)}>{t("slot_vary")}</CockpitButton>
          <CockpitButton className={small} disabled={!free || !drums} title={drums ? target : t("slot_drums")} onClick={() => fillSlotOf(roll)}>{t("slot_fill")}</CockpitButton>
          {shown && <CockpitButton className={small} tone="danger" title={t("slot_clear_hint")} onClick={() => emptySlot(track.id, shown)}>{t("slot_clear", { slot: shown })}</CockpitButton>}
        </div>
      </div>
      <LiveSwitch track={track} />
      <form className="flex flex-col gap-1.5" onSubmit={(e) => { e.preventDefault(); placeChain(track.id, chain) }}>
        <label htmlFor="slot-chain"><b className="text-[#e8eef8]">{t("slot_chain")}</b> {t("slot_chain_hint")}</label>
        <div className="flex gap-1">
          <input
            id="slot-chain" value={chain} maxLength={2000} placeholder="AABA" autoComplete="off" spellCheck={false}
            onChange={(e) => keep({ chain: e.target.value })} className={`${PICK} flex-1 uppercase placeholder:text-[#9aa7bc]/60`}
          />
          <CockpitButton type="submit" className={small} disabled={chain.trim() === ""} title={t("slot_place_hint")}>{t("slot_place")}</CockpitButton>
        </div>
      </form>
    </div>
  )
}
