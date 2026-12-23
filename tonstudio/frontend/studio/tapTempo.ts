// Tippen fürs Tempo am offenen Song. Eine Reihe gehört zu einem Song und einem Tempo-Abschnitt: Läuft die Wiedergabe
// über einen Tempowechsel, beginnt sie neu, sonst bekäme der neue Abschnitt das Tempo des alten.
import { addTap, tapRate } from "../core/tap"
import { tempoIndex } from "../core/time"
import { setTappedTempo } from "../edit/tempo"
import { grab } from "./history"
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
  if (taps.length === 1) grab(0)          // eine Reihe ist ein Schritt im Verlauf, egal wie langsam getippt wird
  const rate = tapRate(taps)
  if (rate !== null) change("tempo", (s) => setTappedTempo(s, tick, rate), "tempo")
}
