import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { EFFECTS, SENDS } from "../../edit/effectModel"
import { applyChain, channelOf, setSend, type Channel } from "../../edit/effects"
import { FollowBadge } from "../automation/FollowBadge"
import { Frame } from "../piano/ToolWindow"
import { useStudio } from "../store"
import { FxCard } from "./FxCard"
import { DialRow } from "./fxParts"
import { chainOf, CHAIN_IDS } from "./fxPresets"
import { SidechainCard } from "./SidechainCard"

export interface FxSpot {
  channel: Channel
  /** Bekommt nach dem Schließen den Fokus */
  button: HTMLElement
  /** Kanalzug, neben dem das Fenster steht: Fader, Stumm und Solo bleiben frei. */
  strip: { current: HTMLElement | null }
}
const SHARE = [0, 1, 0] as const

/** Effektfeld eines Kanalzugs. Es bleibt offen, damit man beim Drehen zuhören kann. */
export function FxWindow({ spot: { channel, strip: anchor }, name, onClose }: { spot: FxSpot; name: string; onClose: () => void }) {
  const { t } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const strip = useStudio((s) => (s.song ? channelOf(s.song, channel) : undefined))
  if (!strip) return null
  const chain = chainOf(strip.effects, strip.sends)
  const label = t("fx_window", { name })
  return (
    <Frame label={label} title={<p className="min-w-0 truncate text-sm font-black text-[#e8eef8]">{label}</p>} width={640} beside anchor={anchor} onClose={onClose}>
      <div role="group" aria-label={t("fx_chains")} title={t("fx_chains_hint")} className="mb-2 flex flex-wrap items-center gap-1.5">
        <span aria-hidden className="mr-1">{t("fx_chains")}</span>
        {CHAIN_IDS.map((id) => (
          <CockpitButton key={id} data-chain={id} className="px-2 py-1" tone={chain === id ? "primary" : "default"} aria-pressed={chain === id} onClick={() => change("fx_chain", (s) => applyChain(s, channel, id))}>
            {t(`fx_chain_${id}`)}
          </CockpitButton>
        ))}
      </div>
      <div className="grid gap-2 min-[600px]:grid-cols-2">
        {EFFECTS.map((effect) => <FxCard key={effect} channel={channel} name={effect} />)}
        <section data-sends aria-label={t("fx_sends")} title={t("fx_sends_hint")} className="rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-innen,17_24_39))] p-2">
          <p aria-hidden className="mb-1.5 flex min-h-6 items-center font-black text-[#e8eef8]">{t("fx_sends")}</p>
          {SENDS.map((send) => {
            const title = t("fx_send", { name: t(`fx_${send}`) })
            return (
              <DialRow
                key={send} label={title} name={title} field="share" range={SHARE} value={strip.sends?.[send] ?? 0}
                badge={<FollowBadge owner={channel} param={`sends.${send}`} name={title} />}
                onChange={(share) => change("fx_send", (s) => setSend(s, channel, send, share), `fx_send ${channel.kind} ${channel.id} ${send}`)}
              />
            )
          })}
        </section>
        <SidechainCard channel={channel} />
      </div>
    </Frame>
  )
}
