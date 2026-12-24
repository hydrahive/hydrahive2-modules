// Laufende Lautheits-Messung am Ausgang des Motors, solange das Mischpult offen ist. Der Motor entsteht erst beim ersten
// Play und verschwindet mit dem Projekt, die Messung hängt sich jeweils neu an.
import { LoudnessMeter, type LoudnessStep } from "../../engine/loudness"
import { audio, usePlayer } from "../player"

/** So oft wird nachgesehen, ob es einen Motor gibt: Das Launchpad lädt ihn auch ohne Play. */
const LOOK_MS = 500
export const NOTHING: LoudnessStep = { momentary: -Infinity, short: -Infinity, integrated: -Infinity, peak: 0 }

export interface LoudnessRun {
  reset(): void
  dispose(): void
}
/** Gehört dem Mischpult, nicht der Anzeige: Die zieht auf schmalen Fenstern um, die Messung läuft dabei weiter. */
export interface LoudnessFeed {
  last: LoudnessStep
  run: LoudnessRun | null
  onStep: (() => void) | null
}
/** `onStep` kommt zehnmal je Sekunde und nach jedem Neubeginn. */
export function runLoudness(onStep: (step: LoudnessStep) => void): LoudnessRun {
  let meter: LoudnessMeter | null = null
  let ctx: AudioContext | null = null
  const drop = () => {
    // Der Motor kann schon abgebaut sein, dann hängt nichts mehr daran.
    try { meter?.dispose() } catch { /* schon getrennt */ }
    meter = ctx = null
  }
  const attach = () => {
    const now = audio()
    if ((now?.ctx ?? null) === ctx) return
    drop()
    if (!now) return
    ctx = now.ctx
    meter = new LoudnessMeter(now.ctx, now.engine.output, onStep)
  }
  const reset = () => {
    meter?.reset()
    onStep(NOTHING)
  }
  attach()
  const timer = setInterval(attach, LOOK_MS)
  const leave = usePlayer.subscribe(({ state }, before) => {
    attach()
    if (before.state === "stopped" && state !== "stopped") reset()
  })
  return { reset, dispose: () => { clearInterval(timer); leave(); drop() } }
}
