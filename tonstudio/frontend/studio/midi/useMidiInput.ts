import { useEffect } from "react"
import { heardAt } from "../player"
import { playIn } from "../record/playIn"
import { useMidi } from "./access"
import { listen } from "./route"

/** Leitet, was von MIDI-Geräten kommt, an diese Spur. */
export function useMidiInput(trackId: string | undefined): void {
  const ready = useMidi((s) => s.state === "ready")
  useEffect(() => {
    if (!ready || trackId === undefined) return
    return listen({ trackId, clock: heardAt, play: (event) => playIn(trackId, event) })
  }, [ready, trackId])
}
