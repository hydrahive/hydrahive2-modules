// Tippen fürs Tempo am offenen Song. Eine Reihe gehört zu einem Song und einem Tempo-Abschnitt: Läuft die Wiedergabe
// über einen Tempowechsel, beginnt sie neu, sonst bekäme der neue Abschnitt das Tempo des alten.
import { addTap, setTappedTempo, tapRate, tempoIndex } from "../core/tap"
import { position } from "./player"
import { useStudio } from "./store"

let taps: number[] = []
let place = ""

/** Ein Schlag. `now`: Zeitstempel des Ereignisses in ms, er ist genauer als die Uhr beim Bearbeiten. */
export function tap(now: number): void {
  const { song, change } = useStudio.getState()
  if (!song) return
  const tick = position()
  const here = `${song.id} ${tempoIndex(song.tempo_map, tick)}`
  taps = addTap(here === place ? taps : [], now)
  place = here
  const rate = tapRate(taps)
  if (rate !== null) change("tempo", (s) => setTappedTempo(s, tick, rate))
}
