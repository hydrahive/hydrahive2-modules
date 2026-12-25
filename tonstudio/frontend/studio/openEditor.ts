// Welcher Editor zu einem Block passt: Doppelklick und Eingabetaste.
import { PPQ } from "../core/time"
import { MAX_STEPS } from "../edit/beat"
import { openBeat, openPiano, useLower } from "./lowerStore"
import { chosenPart } from "./piano/roll"
import { selected } from "./selection"
import { useStudio } from "./store"

const chosen = () => chosenPart(useStudio.getState().song, selected())
export const isDrumBlock = (): boolean => chosen()?.track.instrument.drums ?? false
/** Ein Schlagzeug-Block, der sich in Sechzehnteln zeigen lässt. Längere (ganze importierte Spuren) sind in der Pianorolle besser aufgehoben. */
export function fitsBeat(): boolean {
  const { song } = useStudio.getState()
  const found = chosen()
  return !!song && !!found?.track.instrument.drums && song.patterns[found.part.pattern_id].length / MAX_STEPS <= PPQ / 4
}
/** Öffnet den ausgewählten Block. Ist der Beatcomputer schon offen, bleibt er es für Schlagzeug. Melodien zeigen immer ihre Noten. */
export function openEditor(): void {
  if (!chosen() && selected().size > 0) return          // nur Audio-Clips
  const { open, tab } = useLower.getState()
  if ((open && tab === "beat" && isDrumBlock()) || fitsBeat()) openBeat()
  else openPiano()
}
