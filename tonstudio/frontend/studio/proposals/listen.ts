// Vorschlag anhören: Er klingt im Song mit oder allein, ohne darin zu stehen. Der Song in `useStudio`, sein Verlauf und das
// Speichern merken davon nichts. Es endet mit der Wiedergabe, einem anderen Song, einer Aufnahme und Live.
import { create } from "zustand"
import { barBefore } from "../../core/bars"
import { isArrangement, placesOf, withArrangement, type ArrangementProposal, type Places } from "../../edit/arrangement"
import { isLyrics } from "../../edit/lyricsProposal"
import { isMix, movedSince, withMixProposal, type MixProposal } from "../../edit/mixProposal"
import { heardProposal, type Proposal } from "../../edit/proposals"
import type { Song } from "../../types"
import { useEditNotice } from "../blockActions"
import { playEnd } from "../facts"
import { useLaunchpad, useLive } from "../live"
import { hearNow, heardMix, useMixes } from "../mixer/mixActions"
import { padRecording, usePadRecorder } from "../padRecorder"
import { attachSuggestion, loadAudio, play, position, resend, seekSounding, setSuggestion, soundingTick, stop, usePlayer } from "../player"
import { useRecorder } from "../record/recorderState"
import { useStudio } from "../store"
import { fullProposal } from "./store"

interface ListenState {
  /** Vorschlag, der gerade zu hören ist oder dafür lädt */
  id: string | null
  /** Ohne den Rest des Songs */
  alone: boolean
}
export const useListen = create<ListenState>()(() => ({ id: null, alone: false }))

/** Zählt Klicks: Ein Vorschlag, dessen Noten noch laden, darf nach dem nächsten Klick nicht mehr losspielen. */
let turn = 0
type Heard = Proposal | ArrangementProposal | MixProposal
let current: { proposal: Heard; layer: Layer } | null = null
/** Die Wiedergabe lief schon vorher und soll danach weiterlaufen. */
let joined = false

const busy = () => useRecorder.getState().state !== "off" || padRecording() || useLaunchpad.getState().playing || Object.keys(useLive.getState().tracks).length > 0

interface Layer {
  apply(song: Song): Song
  /** Warum der Vorschlag nicht mehr zu diesem Song passt, sonst `null` */
  problem(song: Song): unknown
  /** Nur bei einem Ablauf */
  places: Places | null
}
/** Legt den Vorschlag über den Song. Gleicher Song, gleiches Ergebnis: Sonst rechnete der Transport jedes Mal alles neu. */
function layer(proposal: Heard, alone: boolean, places: Places | null): Layer {
  let last: { song: Song; out: Song; error: unknown } | null = null
  const read = (song: Song) => {
    if (last?.song === song) return last
    try {
      last = { song, out: isArrangement(proposal) ? withArrangement(song, proposal) : isMix(proposal) ? withMixProposal(song, proposal) : heardProposal(song, proposal, alone), error: null }
    } catch (error) {
      // Passt nach einer Änderung am Song nicht mehr. Gleich endet das Anhören, bis dahin bleibt, was klang: Sonst läge die Stelle womöglich hinter dem Ende.
      last = { song, out: last?.out ?? song, error }
    }
    return last
  }
  return { apply: (song) => read(song).out, problem: (song) => read(song).error, places }
}

/** Nimmt den Vorschlag wieder heraus. Was erst fürs Anhören losgelaufen ist, hält an. */
export function endListening(): void {
  turn++
  if (useListen.getState().id === null) return
  const mine = current !== null
  current = null
  useListen.setState({ id: null })
  if (!mine) return
  const { state, loading } = usePlayer.getState()
  if (!joined && (state !== "stopped" || loading)) stop()
  setSuggestion(null)
  resend()
}

/** Ein Mix klingt dort weiter, wo der Song gerade ist: So lassen sich alt und neu an derselben Stelle vergleichen. */
function hearMix({ apply }: Layer, song: Song): void {
  hearNow()          // Sonst läge er über einem Stand, der gerade zum Vergleich klingt.
  // `position` zählt im Song, auch wenn bis eben ein vorgeschlagener Ablauf klang.
  setSuggestion(apply, null, usePlayer.getState().state !== "stopped" && position() >= playEnd(song) ? 0 : undefined)
  resend()
}

/** Ein Ablauf beginnt einen Takt vor der ersten Änderung: So ist der neue Übergang gleich zu hören. */
function beginning({ apply, places }: Layer, song: Song): number {
  if (!places) return 0
  return Number.isFinite(places.same) ? barBefore(apply(song).signature_map, places.same) : 0
}

/**
 * Direkt aus einem Klick oder Tastendruck aufrufen, sonst sperrt der Browser den Ton. Noch einmal derselbe: Schluss damit.
 * `entry`: ab diesem Abschnitt eines vorgeschlagenen Ablaufs, dann springt der zweite Klick nur dorthin.
 */
export async function listen(id: string, entry?: number): Promise<void> {
  const again = useListen.getState().id === id
  if (again && entry !== undefined) {
    const start = current?.layer.places?.starts[entry]
    if (start !== undefined) seekSounding(start)
    return
  }
  // Wer vom einen zum nächsten Vorschlag wechselt, hört ohne Pause weiter.
  const kept = current !== null && !again ? joined : null
  if (again) return endListening()
  if (busy()) return useEditNotice.setState({ error: null, hint: "proposal_busy", trackId: undefined })
  const mine = ++turn
  const songId = useStudio.getState().song?.id
  useListen.setState({ id })
  void loadAudio()
  try {
    const proposal = await fullProposal(id)
    const { song } = useStudio.getState()
    if (mine !== turn) return
    if (!proposal || isLyrics(proposal) || !song || song.id !== songId || busy()) return endListening()
    const order = isArrangement(proposal) ? proposal : null
    const next = layer(proposal, useListen.getState().alone, order && placesOf(order))
    const problem = next.problem(song)          // geht es nicht, steht hier der Grund
    if (problem !== null) throw problem
    const running = usePlayer.getState().state !== "stopped"
    joined = kept ?? running
    current = { proposal, layer: next }
    if (isMix(proposal)) hearMix(next, song)
    else setSuggestion(next.apply, next.places, isArrangement(proposal) ? next.places?.starts[entry ?? -1] ?? beginning(next, song) : proposal.tick_start)
    if (!running) await play()
  } catch (error) {
    if (mine !== turn) return
    endListening()
    useEditNotice.setState({ error, hint: null, trackId: undefined })
  }
}

export function setAlone(alone: boolean): void {
  useListen.setState({ alone })
  const { song } = useStudio.getState()
  if (!current || !song || isArrangement(current.proposal) || isMix(current.proposal)) return
  const { proposal } = current
  current.layer = layer(proposal, alone, null)
  // Allein ist es womöglich schon vorbei. Dann von vorn, sonst wäre gleich Schluss.
  const over = soundingTick() >= playEnd(current.layer.apply(song))
  setSuggestion(current.layer.apply, null, over ? proposal.tick_start : undefined)
  resend()
}

usePlayer.subscribe((now, before) => {
  if (current && now.state === "stopped" && !now.loading && (before.state !== "stopped" || before.loading)) endListening()
})
useStudio.subscribe(({ song }, { song: before }) => {
  if (song === before || useListen.getState().id === null) return
  if (!song || song.id !== before?.id) return endListening()
  if (!current) return
  // Passt nach dieser Änderung nicht mehr dazu, etwa weil die Spur weg ist, anders transponiert oder ein Abschnitt verschoben.
  const { proposal } = current, error = current.layer.problem(song)
  if (error === null) {
    // Wer an einem dieser Regler dreht, will ihn hören, nicht den Vorschlag.
    if (isMix(proposal) && knobs(song, proposal) !== knobs(before!, proposal)) handOver()
    return
  }
  endListening()
  useEditNotice.setState({ error, hint: null, trackId: undefined })
})
/** Aufnahme und Live brauchen den Song, wie er ist. Die Wiedergabe gehört dann ihnen. */
function handOver(): void {
  if (useListen.getState().id === null) return
  joined = true
  endListening()
}
attachSuggestion(handOver)
const knobs = (song: Song, proposal: MixProposal) => JSON.stringify(movedSince(song, proposal).map(({ change: { kind, id }, control, now }) => [kind, id, control, now]))
/** Klingt ein gesicherter Stand zum Vergleich, endet das Anhören eines Mix. */
useMixes.subscribe((state) => { if (current && isMix(current.proposal) && heardMix(useStudio.getState().song, state)) handOver() })
const yieldTo = (): void => { if (busy()) handOver() }
useRecorder.subscribe(yieldTo)
usePadRecorder.subscribe(yieldTo)
useLaunchpad.subscribe(yieldTo)
useLive.subscribe(yieldTo)
