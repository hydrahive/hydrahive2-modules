import { useTranslation } from "react-i18next"
import { curveOf } from "../../edit/automation"
import { mixSteps, movedSince, type MixProposal, type MixStep } from "../../edit/mixProposal"
import type { Song } from "../../types"
import { useParamText } from "../automation/useParamText"

/** Name eines Kanalzugs, wie er im Mischpult steht */
function useChannelName(song: Song) {
  const { t } = useTranslation("tonstudio")
  return ({ kind, id }: MixStep["change"]): string => {
    if (kind === "master") return t("mixer_master")
    if (kind === "track") return song.tracks.find((x) => x.id === id)?.name || t("proposal_track_unnamed")
    return t("group_label", { name: song.groups?.find((x) => x.id === id)?.name || t("group_unnamed"), interpolation: { escapeValue: false } })
  }
}

/** Vorgeschlagener Mix: je Kanalzug die Regler mit dem Wert jetzt und danach, dazu was seine Wirkung einschränkt */
export function MixChanges({ song, item }: { song: Song; item: MixProposal }) {
  const { t } = useTranslation("tonstudio")
  const words = useParamText()
  const channel = useChannelName(song)
  const plain = { interpolation: { escapeValue: false } }
  const steps = mixSteps(song, item)
  const label = ({ control }: MixStep) => (control === "mute" ? t("proposal_mix_mute") : words.name(control))
  const value = ({ control }: MixStep, x: number | boolean) => (control === "mute" ? t(x ? "proposal_mix_on" : "proposal_mix_off") : words.value(control, x as number))
  const list = (some: readonly MixStep[]) => {
    const names = some.slice(0, 6).map((s) => `${channel(s.change)}: ${label(s)}`).join(", ")
    return some.length > 6 ? `${names} ${t("proposal_order_more", { count: some.length - 6 })}` : names
  }
  const moved = new Set(movedSince(song, item).map((m) => `${m.change.kind} ${m.change.id} ${m.control}`))
  const touched = steps.filter((s) => s.now !== s.after && moved.has(`${s.change.kind} ${s.change.id} ${s.control}`))
  const curved = steps.filter(({ change, control }) => control !== "mute" && curveOf(song, change.kind === "master" ? { kind: "master" } : { kind: change.kind, id: change.id }, control)?.on)
  const solo = song.tracks.some((x) => x.solo) || (song.groups?.some((g) => g.solo) ?? false)
  return (
    <>
      <ul data-mix-changes tabIndex={0} aria-label={t("proposal_mix_list")} className="flex max-h-56 flex-col gap-1 overflow-y-auto rounded-[4px] bg-[rgb(var(--hh-s-tief,13_20_32))] px-2 py-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#69d7ff]">
        {item.changes.map((change) => (
          <li key={`${change.kind} ${change.id}`} data-mix-target={change.id ?? "master"} className="flex flex-col">
            <b className="break-words text-[#e8eef8]">{channel(change)}</b>
            {steps.filter((s) => s.change === change).map((s) => (
              <span key={s.control} data-mix-control={s.control} className="flex flex-wrap gap-x-1.5 pl-2 text-[11px]">
                <span>{label(s)}:</span>
                {s.now === s.after ? <span>{t("proposal_mix_already", { value: value(s, s.after), ...plain })}</span> : (
                  <span><span className="sr-only">{t("proposal_mix_from")} </span>{value(s, s.now)}<span aria-hidden> → </span><span className="sr-only"> {t("proposal_mix_to")} </span><b className="text-[#c8f2ff]">{value(s, s.after)}</b></span>
                )}
              </span>
            ))}
          </li>
        ))}
      </ul>
      {touched.length > 0 && <p data-mix-moved className="break-words text-amber-200">{t("proposal_mix_moved", { names: list(touched), ...plain })}</p>}
      {curved.length > 0 && <p data-mix-curved className="break-words text-amber-200">{t("proposal_mix_curved", { names: list(curved), ...plain })}</p>}
      {solo && <p data-mix-solo className="text-amber-200">{t("proposal_mix_solo")}</p>}
    </>
  )
}
