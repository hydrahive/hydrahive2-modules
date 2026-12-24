import { AudioWaveform } from "lucide-react"
import { useEffect, useRef } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { padOf } from "../../edit/pads"
import { displayName } from "../../libraryView"
import type { Roll } from "../piano/roll"
import { openWindow, useToolWindow } from "../piano/toolWindows"
import { ToolWindow } from "../piano/ToolWindow"
import { useStudio } from "../store"
import { freezeOrThaw } from "../trackActions"
import { rowName } from "./drumNames"
import { useRowChoice } from "./rowChoice"
import { dropSample, putSample, trimPad, wholeFile } from "./sampleActions"
import { SamplePicker } from "./SamplePicker"
import { SampleSettings } from "./SampleSettings"
import { findSample, useSamples } from "./sampleStore"
import { SampleWave } from "./SampleWave"

/** Knopf und Fenster „Sample“: eigener Klang für die gewählte Zeile */
export function SampleWindow({ roll }: { roll: Roll }) {
  const { t, i18n } = useTranslation("tonstudio")
  const open = useToolWindow((s) => s.open === "sample")
  const { chosen } = useRowChoice(roll)
  const name = rowName(chosen, roll.track.instrument.drums, i18n.language)
  return (
    <ToolWindow
      label={t("sample")} hint={t("sample_hint")} width={400} named open={open} onOpen={(on) => openWindow(on ? "sample" : null)} icon={<AudioWaveform size={13} aria-hidden />}
      title={<p className="min-w-0 truncate font-black text-[#e8eef8]">{t("sample_of", { name })}</p>}
    ><SamplePanel roll={roll} pitch={chosen} /></ToolWindow>
  )
}

function SamplePanel({ roll: { track }, pitch }: { roll: Roll; pitch: number }) {
  const { t } = useTranslation("tonstudio")
  const projectId = useStudio((s) => s.projectId)
  const { items, busy, load } = useSamples()
  const pad = padOf(track, pitch)
  const item = pad && findSample(items, pad.source_rel)
  const box = useRef<HTMLDivElement>(null)
  // Bei jedem Öffnen: In der Bibliothek kann sich etwas geändert haben.
  useEffect(() => void load(projectId), [load, projectId])
  // Knöpfe verschwinden oder sperren sich nach dem Klick und nähmen den Fokus mit. Esc träfe dann das Fenster nicht mehr.
  useEffect(() => {
    if (document.activeElement === document.body) box.current!.closest<HTMLElement>("[role=dialog]")?.focus({ preventScroll: true })
  }, [pad === undefined, busy, track.frozen])
  return (
    <div ref={box} className="flex flex-col gap-2">
      {track.frozen && (
        <div role="status" className="flex items-center gap-2 text-[#c8f2ff]">
          <span className="min-w-0 flex-1">{t("edit_hint_frozen")}</span>
          <CockpitButton className="px-2 py-1" tone="primary" onClick={() => freezeOrThaw(track.id)}>{t("track_thaw")}</CockpitButton>
        </div>
      )}
      <fieldset disabled={track.frozen} className={`flex min-w-0 flex-col gap-2 ${track.frozen ? "opacity-50" : ""}`}>
        {pad ? (
          <div className="flex items-center gap-2">
            <b className="min-w-0 flex-1 truncate text-[#c8f2ff]">{item ? displayName(item, (date) => t("song_from", { date })) : t("sample")}</b>
            <CockpitButton className="px-2 py-1" tone="danger" title={t("sample_clear_hint")} onClick={() => dropSample(track.id, pitch)}>{t("sample_clear")}</CockpitButton>
          </div>
        ) : <p>{t("sample_intro")}</p>}
        {pad && items && !item && <p role="alert" className="text-[#fbbf24]">{t("sample_lost")}</p>}
        {item && <SampleWave key={`${track.id} ${pitch} ${pad.source_rel}`} range={pad} duration={item.duration} locked={track.frozen === true} onTrim={(edge, seconds, total) => trimPad(track.id, pitch, edge, seconds, total)} onWhole={() => wholeFile(track.id, pitch)} />}
        {pad && <SampleSettings key={`${track.id} ${pitch}`} track={track} pitch={pitch} pad={pad} />}
        <SamplePicker current={item} onPick={({ source_rel }) => putSample(track.id, pitch, source_rel)} />
      </fieldset>
    </div>
  )
}
