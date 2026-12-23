import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { barAt } from "../core/bars"
import { lengthText, parseLength, parsePlace, placeText } from "../core/barText"
import { PPQ } from "../core/time"
import { renameParts, setLength, setOffset, setStart, stepLength, stepOffset, type PartsInfo } from "../edit/inspect"
import { moveParts } from "../edit/parts"
import type { SignaturePoint } from "../types"
import { editSong, runAction } from "./blockActions"
import { Field } from "./Field"

/** Werte der ausgewählten Blöcke. Verschiedene Werte stehen als „verschieden“ da, eine Eingabe gilt für alle. */
export function BlockInspector({ info, map }: { info: PartsInfo; map: SignaturePoint[] }) {
  const { t } = useTranslation("tonstudio")
  const { ids, count, first, ghosts, sharing, slot } = info
  const { signature } = barAt(map, first)
  const beat = (PPQ * 4) / signature.den
  const by = (big: boolean) => (big ? beat * signature.num : beat)
  const mixed = t("mixed")
  const merge = `${ids[0]} ${count}`
  const span = (text: string) => parseLength(signature, text)
  return (
    <>
      <Field
        label={t("name")} value={info.name ?? ""} mixed={info.name === null ? mixed : undefined} maxLength={120} hint={ghosts > 0 ? t("block_name_shared") : undefined}
        onCommit={(name) => editSong("block_name", (s) => renameParts(s, ids, name))}
      />
      <Field
        label={t("block_start")} value={placeText(map, first)} mixed={info.sameStart ? undefined : t("mixed_from", { place: placeText(map, first) })}
        hint={count > 1 ? `${t("block_start_hint")} ${t("block_start_group")}` : t("block_start_hint")} valid={(text) => parsePlace(map, text) !== null}
        onCommit={(text) => editSong("move", (s) => setStart(s, ids, parsePlace(map, text)!))}
        onStep={(d, big) => editSong("move", (s) => moveParts(s, ids, { ticks: d * by(big) }), `start ${merge}`)}
      />
      <Field
        label={t("fact_length")} value={info.length === null ? "" : lengthText(signature, info.length)} mixed={info.length === null ? mixed : undefined}
        hint={t("block_length_hint")} valid={(text) => (span(text) ?? 0) > 0}
        onCommit={(text) => editSong("resize", (s) => setLength(s, ids, span(text)!))}
        onStep={(d, big) => editSong("resize", (s) => stepLength(s, ids, d * by(big), beat), `length ${merge}`)}
      />
      <Field
        label={t("block_offset")} value={info.offset === null ? "" : lengthText(signature, info.offset)} mixed={info.offset === null ? mixed : undefined}
        hint={t("block_offset_hint")} valid={(text) => span(text) !== null}
        onCommit={(text) => editSong("offset", (s) => setOffset(s, ids, span(text)!))}
        onStep={(d, big) => editSong("offset", (s) => stepOffset(s, ids, d * by(big)), `offset ${merge}`)}
      />
      <div className="flex items-center gap-2 text-xs text-[#9aa7bc]">
        <span aria-hidden className="w-24 shrink-0">{t("step_mute")}</span>
        <CockpitButton
          aria-label={t("step_block_mute")} aria-pressed={info.mute ?? "mixed"} tone={info.mute === false ? "default" : "primary"} className="flex-1 px-2 py-1" onClick={() => runAction("mute", 0)}
        >{info.mute === null ? mixed : info.mute ? t("yes") : t("no")}</CockpitButton>
      </div>
      <div className="flex items-start gap-2 text-xs text-[#9aa7bc]">
        <span className="w-24 shrink-0 pt-1">{t("step_ghost")}</span>
        <div data-ghosts className="flex min-w-0 flex-1 flex-col items-start gap-1.5 pt-1 text-[#e8eef8]">
          <span>{ghosts === 0 ? t("no") : ghosts === count ? (sharing > count || !slot ? t("ghost_yes", { count: sharing }) : t("ghost_slot", { slot })) : t("ghost_some", { some: ghosts, all: count })}</span>
          {ghosts > 0 && <CockpitButton className="px-2 py-1" title={t("ghost_release_hint")} onClick={() => runAction("release", 0)}>{t("ghost_release")}</CockpitButton>}
        </div>
      </div>
    </>
  )
}
