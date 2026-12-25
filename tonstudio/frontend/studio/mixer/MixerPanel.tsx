import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { audibleIds } from "../../engine/strip"
import { SENDS, type SendName } from "../../edit/effectModel"
import type { Channel } from "../../edit/effects"
import type { Song } from "../../types"
import { trackColor } from "../facts"
import { MixHint } from "../proposals/MixHint"
import { useFaderGhosts } from "../proposals/useGhosts"
import { useStudio } from "../store"
import { chosenTrack, useTrackChoice } from "../trackChoice"
import { useWide } from "../wide"
import { countOn } from "./fxPresets"
import { FxWindow, type FxSpot } from "./FxWindow"
import { LimiterWindow } from "./LimiterWindow"
import { LoudnessPanel } from "./LoudnessPanel"
import { NOTHING, runLoudness, type LoudnessFeed } from "./loudnessRun"
import { MixesButton } from "./MixesButton"
import { MixesWindow } from "./MixesWindow"
import { MixStrip } from "./MixStrip"
import { keyOf, runLevels } from "./mixLevels"
import { ReturnStrip } from "./ReturnStrip"
import { ReturnWindow } from "./ReturnWindow"

/** Mischpult: je Spur ein Kanalzug, dahinter die Gruppen. Die Summe steht rechts fest, der Rest lässt sich schieben. `tools`: Platz in der Kopfzeile, `null` auf schmalen Fenstern */
export function MixerPanel({ tools }: { tools: HTMLElement | null }) {
  const song = useStudio((s) => s.song)
  return song ? <Mixer key={song.id} song={song} tools={tools} /> : null
}

type Field = SendName | "limiter" | "mixes"

function Mixer({ song, tools }: { song: Song; tools: HTMLElement | null }) {
  const { t, i18n } = useTranslation("tonstudio")
  const { tracks, groups } = song
  const audible = useMemo(() => audibleIds(tracks, groups), [tracks, groups])
  const ghosts = useFaderGhosts(song)
  const chosen = chosenTrack(song, useTrackChoice((s) => s.id))?.id
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => runLevels(root.current!, i18n.language), [i18n.language])
  const [feed] = useState<LoudnessFeed>(() => ({ last: NOTHING, run: null, onStep: null }))
  useEffect(() => {
    const run = feed.run = runLoudness((step) => { feed.last = step; feed.onStep?.() })
    return () => { run.dispose(); feed.run = null }
  }, [feed])
  // Neben der Summe ist auf schmalen Fenstern kein Platz: Dort stehen Hall, Echo und Lautheit am Ende der Züge.
  const wide = useWide()
  // Hall, Echo, Limiter und Mix-Stände haben ein eigenes Feld. Offen ist immer nur eins.
  const [back, setBack] = useState<{ send: Field; wide: boolean; button: HTMLElement; strip: { current: HTMLElement | null } } | null>(null)
  const [spot, setSpot] = useState<FxSpot | null>(null)
  // Noch ein Klick schließt das Feld, ein anderer Zug übernimmt es.
  const onFx = useCallback((channel: Channel, button: HTMLElement) => {
    setBack(null)
    setSpot((now) => (now?.button === button ? null : { channel, button, strip: { current: button.closest<HTMLElement>("[data-channel]") } }))
  }, [])
  // Limiter und Mix-Stände stehen neben dem ganzen festen Teil: Dabei braucht man Lautheit und Summe im Blick.
  const onReturn = useCallback((send: Field, button: HTMLElement) => {
    setSpot(null)
    setBack((now) => (now?.button === button ? null : { send, wide, button, strip: { current: send === "limiter" || send === "mixes" ? root.current!.querySelector<HTMLElement>("[data-fixed]") : button.closest<HTMLElement>("[data-return]") } }))
  }, [wide])
  const onLimiter = useCallback((button: HTMLElement) => onReturn("limiter", button), [onReturn])
  const mixesButton = <MixesButton song={song} open={back?.send === "mixes"} onOpen={(button) => onReturn("mixes", button)} />
  const returns = SENDS.map((send) => <ReturnStrip key={send} send={send} open={back?.send === send} onOpen={onReturn} />)
  const open = spot && keyOf(spot.channel.kind, spot.channel.id)
  const named = spot && (spot.channel.kind === "track" ? tracks : groups ?? []).find((x) => x.id === spot.channel.id)
  // Der Zug ist weg, etwa gelöscht: Mit ihm geht sein Feld.
  if (spot && !named) setSpot(null)
  // Hall und Echo sind umgezogen, das Feld stünde sonst neben nichts.
  if (back && back.send !== "limiter" && back.wide !== wide) setBack(null)
  const closeBack = () => { setBack(null); back?.button.focus() }
  return (
    // Rechts bleibt Platz für den schwebenden Hilfe-Knopf, sonst verdeckte er Wert und Namen der Summe.
    <div ref={root} data-mixer className="flex min-h-0 flex-1 overflow-y-auto py-1 pl-2 pr-16">
      <div role="group" aria-label={t("mixer_strips")} className="flex min-h-[200px] min-w-0 flex-1 gap-1 overflow-x-auto pr-2">
        {tracks.length === 0 && <p className="m-auto text-sm text-[#9aa7bc]">{t("tracks_empty")}</p>}
        {tracks.map((x, i) => (
          <MixStrip key={x.id} kind="track" id={x.id} name={x.name || t("track_unnamed")} color={trackColor(x, i)} gain={x.gain_db} ghost={ghosts.get(keyOf("track", x.id))} pan={x.pan} mute={x.mute} solo={x.solo} quiet={!audible.has(x.id)} chosen={x.id === chosen} fx={countOn(x)} fxOpen={open === keyOf("track", x.id)} onFx={onFx} />
        ))}
        {groups?.map((g) => {
          const first = tracks.findIndex((x) => x.group === g.id)
          return (
            <MixStrip
              key={`g ${g.id}`} kind="group" id={g.id} name={g.name || t("group_unnamed")} color={g.color ?? (first < 0 ? "#9aa7bc" : trackColor(tracks[first], first))}
              gain={g.gain_db ?? 0} ghost={ghosts.get(keyOf("group", g.id))} pan={g.pan ?? 0} mute={g.mute} solo={g.solo} quiet={!tracks.some((x) => x.group === g.id && audible.has(x.id))}
              fx={countOn(g)} fxOpen={open === keyOf("group", g.id)} onFx={onFx}
            />
          )
        })}
        {!wide && returns}
        {!wide && <LoudnessPanel feed={feed} />}
        {!wide && <MixHint />}
        {!wide && mixesButton}
      </div>
      <div data-fixed className="flex min-h-[200px] shrink-0 gap-1 border-l border-[rgb(var(--hh-s-rand,42_54_75))] pl-2">
        {/* Vor Hall und Echo: Sonst klappten deren Felder nach rechts auf und verdeckten die Summe. */}
        {wide && <LoudnessPanel feed={feed} />}
        {wide && returns}
        <MixStrip kind="master" id="" name={t("mixer_master")} color="#e8eef8" gain={song.master.gain_db} ghost={ghosts.get(keyOf("master", ""))} quiet={false} limiterOpen={back?.send === "limiter"} onLimiter={onLimiter} />
      </div>
      {wide && tools && createPortal(<div className="flex min-w-0 items-center gap-2"><MixHint />{mixesButton}</div>, tools)}
      {back && (back.send === "mixes" ? <MixesWindow song={song} strip={back.strip} onClose={closeBack} /> : back.send === "limiter" ? <LimiterWindow strip={back.strip} onClose={closeBack} /> : <ReturnWindow key={back.send} send={back.send} strip={back.strip} onClose={closeBack} />)}
      {spot && named && (
        <FxWindow
          key={open} spot={spot} name={named.name || (spot.channel.kind === "track" ? t("track_unnamed") : t("group_unnamed"))}
          onClose={() => { setSpot(null); spot.button.focus() }}
        />
      )}
    </div>
  )
}
