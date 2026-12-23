import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { MidiTrack } from "../types"
import { failureText } from "./failure"
import { familyName, soundGroups, type SoundGroup } from "./soundNames"
import { BUILTIN, isMissing, MAX_BANK_MB, useSounds } from "./soundStore"
import { useStudio } from "./store"
import { StudioDialog } from "./StudioDialog"
import { setSound, type SoundChoice } from "./trackEdits"

const field = "min-w-0 rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-2 py-1.5 text-sm text-[#e8eef8]"

/** Pfeiltasten wandern durch die Klänge, damit Tab nicht über 200 Knöpfe muss. */
function moveFocus(e: KeyboardEvent<HTMLElement>): void {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.code]
  if (!step) return
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button")]
  const next = all[all.indexOf(document.activeElement as HTMLElement) + step]
  if (!next) return
  e.preventDefault()
  next.focus()
}

/** Klang einer Spur wählen: mitgelieferte Klangbank oder eigene, die hier auch hochgeladen und gelöscht werden. */
export function SoundDialog({ track, onClose }: { track: MidiTrack; onClose: () => void }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { projectId, banks, presets, busy, load, need, upload, remove } = useSounds()
  const { instrument } = track
  const lost = isMissing(banks, instrument.soundfont)
  const [bankId, setBankId] = useState(lost ? BUILTIN : instrument.soundfont)
  const [search, setSearch] = useState("")
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState("")
  const input = useRef<HTMLInputElement>(null)
  const listBox = useRef<HTMLDivElement>(null)
  const bank = banks?.find((b) => b.id === bankId)
  const list = presets[bankId]
  const groups = useMemo(() => soundGroups(list ?? [], bankId === BUILTIN, search, i18n.language), [list, bankId, search, i18n.language])
  const failed = (e: unknown) => setError(failureText(e, i18n.language, t("offline")))

  useEffect(() => {
    need(bankId).catch(failed)
    // Nur beim Wechsel der Klangbank
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bankId])
  useEffect(() => {
    load(projectId).catch(failed)
    // Einmal beim Öffnen: Ein anderes Fenster kann Klangbänke geändert haben
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Die Liste beginnt beim gewählten Klang
  useEffect(() => {
    listBox.current?.querySelector("[aria-pressed='true']")?.scrollIntoView({ block: "center" })
  }, [list])

  function show(id: string) {
    setBankId(id)
    setAsking(false)
    setError("")
  }

  async function addFile(file: File) {
    setError("")
    if (file.size > MAX_BANK_MB * 1024 * 1024) return setError(t("bank_too_big", { limit: MAX_BANK_MB }))
    try {
      show((await upload(file)).id)
      setSearch("")
    } catch (e) {
      failed(e)
    }
  }

  async function removeBank() {
    setError("")
    try {
      if (await remove(bankId)) show(BUILTIN)
      else setError(t("bank_delete_blocked"))
    } catch (e) {
      failed(e)
    }
    setAsking(false)
  }

  function choose(sound: SoundChoice) {
    useStudio.getState().change("sound", (s) => setSound(s, track.id, sound))
    onClose()
  }

  const groupName = (id: SoundGroup["id"]) =>
    id === "kits" ? t("sound_kits") : id === "sounds" ? t("sound_sounds") : familyName(id, i18n.language)
  const current = ({ bank: b, program, drums }: SoundChoice) => instrument.soundfont === bankId && instrument.bank === b
    && instrument.program === program && instrument.drums === drums

  return (
    <StudioDialog
      wide title={t("sound_title", { name: track.name || t("track_unnamed") })} onClose={onClose}
      footer={<CockpitButton onClick={onClose}>{t("close")}</CockpitButton>}
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-0.5 text-[11px] text-[#9aa7bc]">{t("sound_search")}
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("sound_search_hint")} className={field} />
          </label>
          <label className="flex min-w-0 flex-col gap-0.5 text-[11px] text-[#9aa7bc]">{t("bank")}
            <select value={bankId} onChange={(e) => show(e.target.value)} className={`${field} max-w-60`}>
              <option value={BUILTIN}>{t("bank_builtin")}</option>
              {banks?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
          <input ref={input} type="file" accept=".sf2,.sf3" hidden data-soundfont
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ""
              if (file) void addFile(file)
            }}
          />
          <CockpitButton disabled={busy !== null || !projectId} onClick={() => input.current?.click()}>
            {busy === "upload" ? t("uploading") : t("bank_upload")}
          </CockpitButton>
          {bank && !asking && <CockpitButton tone="danger" disabled={busy !== null} onClick={() => setAsking(true)}>{t("bank_delete")}</CockpitButton>}
        </div>
        {lost && <p className="text-sm text-rose-200">{t("sound_missing_long")}</p>}
        {asking && bank && (
          <div role="group" aria-label={t("bank_delete")} className="flex flex-wrap items-center gap-2 rounded-[4px] border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
            <span className="min-w-0 flex-1 break-words">{t("bank_delete_ask", { name: bank.name })}</span>
            <CockpitButton autoFocus disabled={busy !== null} onClick={() => setAsking(false)}>{t("cancel")}</CockpitButton>
            <CockpitButton tone="danger" disabled={busy !== null} onClick={() => void removeBank()}>{t("bank_delete_yes")}</CockpitButton>
          </div>
        )}
        {error && <p role="alert" className="break-words rounded-[4px] border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>}
        <div ref={listBox} onKeyDown={moveFocus} className="flex h-[52dvh] flex-col gap-3 overflow-y-auto pr-1">
          {!list && !error && <p role="status" className="text-sm text-[#9aa7bc]">{t("sound_loading")}</p>}
          {list && groups.length === 0 && <p role="status" className="text-sm text-[#9aa7bc]">{list.length ? t("sound_none") : t("bank_empty")}</p>}
          {groups.map(({ id, sounds }) => (
            <section key={id} aria-label={groupName(id)}>
              <h3 className="mb-1 text-xs font-bold text-[#69d7ff]">{groupName(id)}</h3>
              <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-4">
                {sounds.map(({ preset, label }) => {
                  const choice = { soundfont: bankId, bank: preset.bank, program: preset.program, drums: preset.drums }
                  const on = current(choice)
                  return (
                    <button
                      key={`${preset.bank}-${preset.program}`} type="button" aria-pressed={on} title={label} onClick={() => choose(choice)}
                      className={`truncate rounded-[4px] border px-2 py-1 text-left text-sm ${on
                        ? "border-[#69d7ff]/60 bg-[#69d7ff]/15 font-bold text-[#c8f2ff]"
                        : "border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-innen,17_24_39))] text-[#e8eef8] hover:border-[#69d7ff]/40"}`}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </StudioDialog>
  )
}
