import { Pencil, Save, Trash2 } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { Mix } from "../../edit/mixModel"
import type { Song } from "../../types"
import { Frame, PICK } from "../piano/ToolWindow"
import { MAX_NAME } from "../rowStyle"
import { beginCompare, currentMix, dropMix, freeName, hearNow, hearSide, heardMix, keepHeard, loadMix, nameMix, NOW, pickSide, replaceMix, storeMix, useMixes, whenText, type Side } from "./mixActions"

const SIDES: readonly Side[] = ["a", "b"]
const inText = (target: EventTarget) => target instanceof Element && target.closest("input") !== null

/** Mix-Stände: sichern, laden und beim Abspielen vergleichen. Mit dem Schließen ist wieder der jetzige Mix zu hören. */
export function MixesWindow({ song, strip, onClose }: { song: Song; strip: { current: HTMLElement | null }; onClose: () => void }) {
  const { t, i18n } = useTranslation("tonstudio")
  const state = useMixes()
  const box = useRef<HTMLDivElement>(null)
  const mixes = song.mixes ?? []
  const now = useMemo(() => currentMix(song, state.loaded), [song, state.loaded])
  const heard = heardMix(song, state)
  const suggested = freeName(mixes, (n) => t("mix_name", { n }))
  const [draft, setDraft] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  useEffect(() => { beginCompare(); return hearNow }, [])
  /** Verschwindet das Bedienteil mit dem Fokus, bliebe er sonst nirgends, und Tasten träfen die Blöcke im Song. */
  const stay = () => box.current?.focus({ preventScroll: true })
  // Auch Rückgängig kann die Zeile mit dem Fokus wegnehmen.
  useEffect(() => { if (document.activeElement === document.body) stay() }, [song.mixes])

  function store() {
    storeMix((draft ?? "").trim() || suggested)
    setDraft(null)
    if (mixes.length === 0) beginCompare()
  }
  function keys(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey || inText(e.target)) return
    const side = SIDES.find((s) => s === e.key.toLowerCase())
    if (!side || mixes.length === 0) return
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) hearSide(side)
  }
  return (
    <Frame label={t("mixes")} title={<p className="min-w-0 truncate text-sm font-black text-[#e8eef8]">{t("mixes")}</p>} width={360} beside anchor={strip} onClose={onClose} onKey={keys}>
      <div ref={box} tabIndex={-1} data-mixes-window className="flex flex-col gap-3 outline-none">
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); store() }}>
          <input
            aria-label={t("mix_new_name")} value={draft ?? ""} placeholder={suggested} maxLength={MAX_NAME} autoComplete="off" onChange={(e) => setDraft(e.target.value)}
            className={`${PICK} h-7 flex-1`}
          />
          <CockpitButton type="submit" tone="primary" className="shrink-0 px-2 py-0.5" title={t("mix_store_hint")}>{t("mix_store")}</CockpitButton>
        </form>
        {mixes.length === 0 ? <p>{t("mixes_empty")}</p> : (
          <ul aria-label={t("mixes")} className="flex max-h-56 flex-col gap-1 overflow-y-auto">
            {mixes.map((mix) => (
              <Row
                key={mix.id} mix={mix} state={now?.mix !== mix ? null : now.changed ? "changed" : "set"} when={whenText(mix.created_at, i18n.language)}
                renaming={renaming === mix.id} onRename={(on) => setRenaming(on ? mix.id : null)} onStay={stay} onDrop={() => { stay(); dropMix(mix.id) }}
              />
            ))}
          </ul>
        )}
        {mixes.length > 0 && (
          <section aria-label={t("mix_compare")} className="flex flex-col gap-1.5 border-t border-[rgb(var(--hh-s-rand,42_54_75))] pt-2">
            <b className="text-[#e8eef8]">{t("mix_compare")}</b>
            <div className="grid grid-cols-2 gap-1.5">
              {SIDES.map((side) => (
                <div key={side} className="flex min-w-0 flex-col gap-1.5">
                  <select aria-label={t("mix_side", { side: side.toUpperCase() })} data-side-pick={side} value={state[side]} onChange={(e) => pickSide(side, e.target.value)} className={`${PICK} h-7 w-full`}>
                    <option value={NOW}>{t("mix_now")}</option>
                    {mixes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                  <CockpitButton
                    data-side={side} tone={state.side === side ? "primary" : "default"} aria-pressed={state.side === side} title={t("mix_hear_hint", { side: side.toUpperCase() })}
                    className="h-11 w-full text-lg font-black" onClick={() => hearSide(side)}
                  >{side.toUpperCase()}</CockpitButton>
                </div>
              ))}
            </div>
            <p role="status" className="min-h-8 text-[#e8eef8]">{heard ? t("mix_heard", { name: heard.name }) : t("mix_heard_now")}</p>
            <CockpitButton data-keep aria-disabled={!heard} className="self-start px-2 py-0.5 aria-disabled:opacity-40" title={t("mix_keep_hint")} onClick={() => { if (heard) keepHeard() }}>{t("mix_keep")}</CockpitButton>
          </section>
        )}
      </div>
    </Frame>
  )
}

interface RowProps {
  mix: Mix
  /** Gerade eingestellt, oder seit dem Laden verändert */
  state: "set" | "changed" | null
  when: string
  renaming: boolean
  onRename: (on: boolean) => void
  onStay: () => void
  onDrop: () => void
}
function Row({ mix, state, when, renaming, onRename, onStay, onDrop }: RowProps) {
  const { t } = useTranslation("tonstudio")
  const { id, name } = mix
  const icon = "px-1.5 py-1"
  return (
    <li data-mix={id} data-state={state ?? undefined} className={`flex items-center gap-1 rounded-[4px] border px-1.5 py-1 ${state ? "border-[#69d7ff]/60" : "border-[rgb(var(--hh-s-rand,42_54_75))]"}`}>
      {renaming ? (
        <input
          autoFocus aria-label={t("mix_rename", { name })} defaultValue={name} maxLength={MAX_NAME} autoComplete="off" className={`${PICK} h-7 flex-1`} onFocus={(e) => e.target.select()}
          onBlur={(e) => { nameMix(id, e.target.value); onRename(false) }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== "Escape") return
            e.preventDefault()
            e.stopPropagation()
            if (e.key === "Escape") e.currentTarget.value = name
            onStay()          // verlässt das Feld, das übernimmt den Namen
          }}
        />
      ) : (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-bold text-[#e8eef8]" title={name}>{name}</span>
          <span className="truncate text-[11px]">{when}{state && <span className="text-[#c8f2ff]"> · {state === "set" ? t("mix_is_set") : t("mix_is_changed")}</span>}</span>
        </span>
      )}
      <CockpitButton data-load className="shrink-0 px-2 py-0.5" aria-label={t("mix_load_name", { name })} title={t("mix_load_hint")} onClick={() => { loadMix(id); hearNow() }}>{t("mix_load")}</CockpitButton>
      <CockpitButton data-replace className={icon} aria-label={t("mix_replace", { name })} title={t("mix_replace_hint")} onClick={() => replaceMix(id)}><Save size={13} aria-hidden /></CockpitButton>
      <CockpitButton data-rename className={icon} aria-label={t("mix_rename", { name })} title={t("mix_rename", { name })} onClick={() => onRename(true)}><Pencil size={13} aria-hidden /></CockpitButton>
      <CockpitButton data-drop className={icon} aria-label={t("mix_drop", { name })} title={t("mix_drop", { name })} onClick={onDrop}><Trash2 size={13} aria-hidden /></CockpitButton>
    </li>
  )
}
