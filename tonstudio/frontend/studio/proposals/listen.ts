// Vorschlag anhören: Er klingt im Song mit oder allein, ohne darin zu stehen. Der Song in `useStudio`, sein Verlauf und das
// Speichern merken davon nichts. Es endet mit der Wiedergabe, einem anderen Song, einer Aufnahme und Live.
import { create } from "zustand"
import { heardProposal, type Proposal } from "../../edit/proposals"
import type { Song } from "../../types"
import { useEditNotice } from "../blockActions"
import { useLaunchpad, useLive } from "../live"
import { padRecording, usePadRecorder } from "../padRecorder"
import { loadAudio, play, resend, seek, setSuggestion, stop, usePlayer } from "../player"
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
let current: Proposal | null = null
/** Die Wiedergabe lief schon vorher und soll danach weiterlaufen. */
let joined = false

const busy = () => useRecorder.getState().state !== "off" || padRecording() || useLaunchpad.getState().playing || Object.keys(useLive.getState().tracks).length > 0

/** Legt den Vorschlag über den Song. Gleicher Song, gleiches Ergebnis: Sonst rechnete der Transport jedes Mal alles neu. */
function layer(proposal: Proposal, alone: boolean): (song: Song) => Song {
  let last: { song: Song; out: Song } | null = null
  return (song) => {
    if (last?.song !== song) {
      let out = song
      try {
        out = heardProposal(song, proposal, alone)
      } catch {
        // Passt nach einer Änderung am Song nicht mehr: Er klingt ohne ihn weiter, unten endet dann das Anhören.
      }
      last = { song, out }
    }
    return last.out
  }
}

/** Nimmt den Vorschlag wieder heraus. Was erst fürs Anhören losgelaufen ist, hält an. */
export function endListening(): void {
  turn++
  if (useListen.getState().id === null) return
  const mine = current !== null
  current = null
  useListen.setState({ id: null })
  if (!mine) return
  setSuggestion(null)
  if (!joined && usePlayer.getState().state !== "stopped") stop()
  else if (!joined && usePlayer.getState().loading) stop()
  resend()
}

/** Direkt aus einem Klick oder Tastendruck aufrufen, sonst sperrt der Browser den Ton. Noch einmal derselbe: Schluss damit */
export async function listen(id: string): Promise<void> {
  const again = useListen.getState().id === id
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
    if (!proposal || !song || song.id !== songId || busy()) return endListening()
    heardProposal(song, proposal, useListen.getState().alone)          // geht es nicht, steht hier der Grund
    const running = usePlayer.getState().state !== "stopped"
    joined = kept ?? running
    current = proposal
    setSuggestion(layer(proposal, useListen.getState().alone))
    resend()
    seek(proposal.tick_start)
    if (!running) await play()
  } catch (error) {
    if (mine !== turn) return
    endListening()
    useEditNotice.setState({ error, hint: null, trackId: undefined })
  }
}

export function setAlone(alone: boolean): void {
  useListen.setState({ alone })
  if (!current) return
  setSuggestion(layer(current, alone))
  resend()
}

usePlayer.subscribe((now, before) => {
  if (current && now.state === "stopped" && !now.loading && (before.state !== "stopped" || before.loading)) endListening()
})
useStudio.subscribe(({ song }, { song: before }) => {
  if (song === before || useListen.getState().id === null) return
  if (!song || song.id !== before?.id) return endListening()
  if (!current) return
  try {
    heardProposal(song, current, useListen.getState().alone)
  } catch (error) {
    // Passt nach dieser Änderung nicht mehr dazu, etwa weil die Spur weg ist oder anders transponiert.
    endListening()
    useEditNotice.setState({ error, hint: null, trackId: undefined })
  }
})
/** Aufnahme und Live brauchen den Song, wie er ist. Die Wiedergabe gehört dann ihnen. */
function yieldTo(): void {
  if (useListen.getState().id === null || !busy()) return
  joined = true
  endListening()
}
useRecorder.subscribe(yieldTo)
usePadRecorder.subscribe(yieldTo)
useLaunchpad.subscribe(yieldTo)
useLive.subscribe(yieldTo)
