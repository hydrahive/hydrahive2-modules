// Ersetzt ../workletUrl im Bündel, siehe scripts/build-render.mjs: Im Browser kommen die Adressen vom Bauen, hier aus dem Auftrag.
export let workletUrl = ""
export let dynamicsUrl = ""
export let stretchLibUrl = ""
/** Statt des Workers rechnet stretchWorker.ts. */
export const stretchWorkerUrl = ""

export function setWorkletPaths(paths: { synth: string; dynamics: string; stretch: string }): void {
  workletUrl = paths.synth
  dynamicsUrl = paths.dynamics
  stretchLibUrl = paths.stretch
}
