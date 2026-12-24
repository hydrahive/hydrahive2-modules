import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { applyChain, channelOf, type Channel } from "../../edit/effects"
import { Frame } from "../piano/ToolWindow"
import { useStudio } from "../store"
import { chainOf, CHAIN_IDS } from "./fxPresets"

export interface FxSpot {
  channel: Channel
  /** Knopf, über dem das Fenster steht */
  anchor: { current: HTMLElement | null }
}

/** Effektfeld eines Kanalzugs. Es bleibt offen, damit man beim Drehen zuhören kann. */
export function FxWindow({ spot: { channel, anchor }, name, onClose }: { spot: FxSpot; name: string; onClose: () => void }) {
  const { t } = useTranslation("tonstudio")
  const change = useStudio((s) => s.change)
  const strip = useStudio((s) => (s.song ? channelOf(s.song, channel) : undefined))
  if (!strip) return null
  const chain = chainOf(strip.effects, strip.sends)
  const label = t("fx_window", { name })
  return (
    <Frame label={label} title={<p className="min-w-0 truncate text-sm font-black text-[#e8eef8]">{label}</p>} width={920} anchor={anchor} onClose={onClose}>
      <div role="group" aria-label={t("fx_chains")} title={t("fx_chains_hint")} className="mb-2 flex flex-wrap items-center gap-1.5">
        <span aria-hidden className="mr-1">{t("fx_chains")}</span>
        {CHAIN_IDS.map((id) => (
          <CockpitButton key={id} data-chain={id} className="px-2 py-1" tone={chain === id ? "primary" : "default"} aria-pressed={chain === id} onClick={() => change("fx_chain", (s) => applyChain(s, channel, id))}>
            {t(`fx_chain_${id}`)}
          </CockpitButton>
        ))}
      </div>
    </Frame>
  )
}
