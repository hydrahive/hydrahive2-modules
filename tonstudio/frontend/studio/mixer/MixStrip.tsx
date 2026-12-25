import { memo } from "react"
import { useTranslation } from "react-i18next"
import type { Channel } from "../../edit/effects"
import { setGroupGain, setGroupPan, setMasterGain, toggleGroupMute, toggleGroupSolo } from "../../edit/groups"
import { FollowBadge, useFollows } from "../automation/FollowBadge"
import { off, toggle } from "../rowStyle"
import { Slider } from "../Slider"
import { pickTrack } from "../slotView"
import { useStudio } from "../store"
import { GAIN_MIN, setGain, setPan, toggleMute, toggleSolo } from "../trackEdits"
import { Fader } from "./Fader"
import { LimiterButton } from "./LimiterButton"
import { keyOf, resetPeak, useClipped, type StripKind } from "./mixLevels"

interface Props {
  kind: StripKind
  /** Leer bei der Summe */
  id: string
  name: string
  color: string
  gain: number
  /** Lautstärke aus dem neuesten Vorschlag für den Mix */
  ghost?: number
  /** Fehlt bei der Summe, ebenso `mute` und `solo` */
  pan?: number
  mute?: boolean
  solo?: boolean
  /** Hier klingt gerade nichts: stumm, oder etwas anderes steht auf Solo */
  quiet: boolean
  chosen?: boolean
  /** So viele Effekte sind an. Fehlt bei der Summe. */
  fx?: number
  /** Das Effektfeld dieses Zugs ist offen */
  fxOpen?: boolean
  onFx?: (channel: Channel, button: HTMLElement) => void
  /** Nur an der Summe */
  limiterOpen?: boolean
  onLimiter?: (button: HTMLElement) => void
}

/** Ein Kanalzug: Panorama, Stumm, Solo, Effekte, Fader und Pegel. Zeichnet nur neu, wenn er sich selbst ändert. */
export const MixStrip = memo(function MixStrip({ kind, id, name, color, gain, ghost, pan, mute, solo, quiet, chosen = false, fx = 0, fxOpen = false, onFx, limiterOpen = false, onLimiter }: Props) {
  const { t, i18n } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const key = keyOf(kind, id)
  const owner = kind === "master" ? { kind } : { kind, id }
  const panFollows = useFollows(owner, "pan")
  const [gainName, panName] = kind === "group" ? [t("mixer_group_gain", { name }), t("mixer_group_pan", { name })] : [t("gain", { name }), t("pan", { name })]
  const clipped = useClipped((s) => s.keys.has(key))
  const db = gain <= GAIN_MIN ? t("gain_off") : gain.toLocaleString(i18n.language, { maximumFractionDigits: 1, signDisplay: "exceptZero" })
  const side = Math.round(Math.abs(pan ?? 0) * 100)
  const place = side === 0 ? t("pan_center") : pan! < 0 ? t("pan_left", { value: side }) : t("pan_right", { value: side })
  const peakName = clipped ? t("mixer_clipped", { name }) : t("mixer_peak", { name })

  function setDb(value: number) {
    if (kind === "track") change("gain", (s) => setGain(s, id, value), `gain ${id}`)
    else if (kind === "group") change("group_gain", (s) => setGroupGain(s, id, value), `group_gain ${id}`)
    else change("master_gain", (s) => setMasterGain(s, value), "master_gain")
  }
  function setSide(value: number) {
    if (kind === "track") change("pan", (s) => setPan(s, id, value), `pan ${id}`)
    else change("group_pan", (s) => setGroupPan(s, id, value), `group_pan ${id}`)
  }
  function switchMute() {
    if (kind === "track") change("mute", (s) => toggleMute(s, id))
    else change("group_mute", (s) => toggleGroupMute(s, id))
  }
  function switchSolo() {
    if (kind === "track") change("solo", (s) => toggleSolo(s, id))
    else change("group_solo", (s) => toggleGroupSolo(s, id))
  }
  return (
    <div
      role="group" aria-label={kind === "group" ? t("group_label", { name }) : name} data-channel={key} data-levels={key}
      // Regler und Knöpfe wirken, ohne die Wahl zu ändern, wie in der Spurliste.
      onPointerDown={(e) => { if (kind === "track" && !(e.target as Element).closest("input, button, [role=slider]")) pickTrack(id) }}
      className={`flex w-[96px] shrink-0 flex-col items-center gap-1 rounded-[4px] border px-1.5 pb-1.5 ${chosen ? "border-[#69d7ff]" : "border-[rgb(var(--hh-s-rand,42_54_75))]"} ${kind === "track" ? "bg-[rgb(var(--hh-s-innen,17_24_39))]" : "bg-[rgb(var(--hh-s-kopf,31_42_61))]"}`}
    >
      <span aria-hidden className={`h-1 w-full rounded-b-[4px] ${quiet ? "opacity-30" : ""}`} style={{ backgroundColor: color }} />
      {pan === undefined ? <span aria-hidden className="h-4" /> : (
        <span className="flex items-center gap-1"><FollowBadge owner={owner} param="pan" name={panName} /><Slider label={panName} value={pan} min={-1} max={1} step={0.05} reset={0} spoken={place} hint={t("pan_hint")} className={panFollows ? "w-[60px]" : "w-20"} onChange={setSide} /></span>
      )}
      {/* Ohne eigenes `aria-label`: Vorleser sollen den Wert nennen, der Tooltip erklärt ihn. */}
      <button
        type="button" data-clipped={clipped || undefined} title={peakName} onClick={() => resetPeak(key)}
        className={`h-5 w-full rounded-[4px] text-[11px] font-bold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff] ${clipped ? "bg-rose-600 text-white" : "bg-[rgb(var(--hh-s-tief,13_20_32))] text-[#9aa7bc]"}`}
      ><span data-peak /></button>
      <div className="flex min-h-[64px] flex-1 gap-1.5">
        <div className={`flex gap-1.5 ${quiet ? "opacity-55" : ""}`}>
          <Fader label={gainName} value={gain} spoken={gain <= GAIN_MIN ? t("quiet_gain") : `${db} dB`} hint={ghost === undefined ? t("mixer_fader_hint") : `${t("mixer_fader_ghost", { db: ghost.toLocaleString(i18n.language, { maximumFractionDigits: 1 }) })} ${t("mixer_fader_hint")}`} ghost={ghost} onChange={setDb} />
          <span aria-hidden className="relative my-[11px] w-2.5 overflow-hidden rounded-[2px] bg-[rgb(var(--hh-s-tief,13_20_32))]">
            <span data-bar className="absolute inset-0 origin-bottom scale-y-0 bg-[linear-gradient(to_top,#34d399_70%,#fbbf24_80%,#fb7185_90%)]" />
            <span data-hold className="absolute inset-0 border-b-2 border-white opacity-0" />
          </span>
        </div>
        {onLimiter && <LimiterButton open={limiterOpen} onOpen={onLimiter} />}
        {mute !== undefined && (
          <span className="flex flex-col gap-1 self-center">
            <button type="button" aria-pressed={mute} aria-label={kind === "group" ? t("group_mute", { name }) : t("mute", { name })} title={kind === "group" ? t("group_mute", { name }) : t("mute", { name })} onClick={switchMute}
              className={`${toggle} ${mute ? "border-amber-300/60 bg-amber-300/20 text-amber-200" : off}`}>M</button>
            <button type="button" aria-pressed={solo} aria-label={kind === "group" ? t("group_solo", { name }) : t("solo", { name })} title={kind === "group" ? t("group_solo", { name }) : t("solo", { name })} onClick={switchSolo}
              className={`${toggle} ${solo ? "border-emerald-300/60 bg-emerald-300/20 text-emerald-200" : off}`}>S</button>
            {kind !== "master" && onFx && (
              <button type="button" data-fx={fx} aria-haspopup="dialog" aria-expanded={fxOpen} aria-label={t("fx_open", { name, on: fx })} title={t("fx_open", { name, on: fx })} onClick={(e) => onFx({ kind, id }, e.currentTarget)}
                className={`flex h-7 w-6 shrink-0 flex-col items-center justify-center rounded-[4px] border text-[10px] font-black leading-[11px] ${fx > 0 ? "border-[#69d7ff]/60 bg-[#69d7ff]/20 text-[#c8f2ff]" : off} ${fxOpen ? "ring-2 ring-[#69d7ff]" : ""}`}
              >FX{fx > 0 && <span className="tabular-nums">{fx}</span>}</button>
            )}
          </span>
        )}
      </div>
      <span className="flex h-4 items-center gap-1 text-[11px] tabular-nums text-[#e8eef8]"><FollowBadge owner={owner} param="gain_db" name={gainName} />{db}</span>
      {kind === "track"
        ? <button type="button" aria-pressed={chosen} title={name} onClick={() => pickTrack(id)} className="w-full truncate rounded-[4px] text-center text-xs font-bold text-[#e8eef8] outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]">{name}</button>
        : <b className="w-full truncate text-center text-xs text-[#e8eef8]" title={name}>{name}</b>}
    </div>
  )
})
