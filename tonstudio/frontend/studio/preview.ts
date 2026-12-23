// Vorhören in der Klang-Auswahl. Eigener AudioContext mit eigenem Motor: So stört das Laden eines Klangs weder die
// Wiedergabe noch deren Regler. Er entsteht beim ersten Vorhören und verschwindet mit dem Dialog.
import { createEngine } from "../engine/engine"
import type { StudioEngine } from "../engine/types"
import { bankLoader } from "./player"
import type { SoundChoice } from "./trackEdits"

const TRACK = "vorhoeren"
/** Kleiner Vorlauf, damit auch der erste Ton pünktlich ist */
const LEAD_S = 0.05

let session: { ctx: AudioContext; engine: Promise<StudioEngine> } | null = null
/** Zählt Vorhören und Schließen: Ein Klang, der noch lädt, darf danach nicht mehr losspielen. */
let turn = 0

/** [Sekunde, Länge, Taste, Anschlag] */
export function phrase({ program, drums }: Pick<SoundChoice, "program" | "drums">): [number, number, number, number][] {
  // Bassdrum, Hi-Hat, Snare, Hi-Hat, dann Bassdrum mit Becken
  if (drums) return [[0, 0.1, 36, 110], [0.2, 0.1, 42, 90], [0.4, 0.1, 38, 110], [0.6, 0.1, 42, 90], [0.8, 0.1, 36, 110], [0.8, 0.6, 49, 90]]
  // Bässe (GM 33–40) zwei Oktaven tiefer
  const root = program >= 32 && program < 40 ? 36 : 60
  return [[0, 0.22, root, 95], [0.22, 0.22, root + 4, 95], [0.44, 0.22, root + 7, 95], [0.66, 0.9, root + 12, 100]]
}

/** Muss direkt aus einem Klick oder Tastendruck kommen, sonst sperrt der Browser den Ton. */
export async function preview(projectId: string, sound: SoundChoice): Promise<void> {
  const mine = ++turn
  if (!session) {
    const ctx = new AudioContext()
    session = { ctx, engine: createEngine(ctx, bankLoader(projectId)) }
  }
  const s = session
  try {
    const engine = await s.engine
    if (mine !== turn) return
    engine.panic()
    const notes = phrase(sound)
    const events = notes.map(([time, , pitch, velocity]) => ({ time, type: "on" as const, pitch, velocity }))
    await engine.setTracks([{ id: TRACK, ...sound, gainDb: 0, pan: 0, mute: false, solo: false }], [{ trackId: TRACK, events }])
    if (mine !== turn) return
    const start = s.ctx.currentTime + LEAD_S
    for (const [at, length, pitch, velocity] of notes) {
      engine.noteOn(TRACK, pitch, velocity, start + at)
      engine.noteOff(TRACK, pitch, start + at + length)
    }
  } catch (e) {
    if (mine !== turn) return               // schon ein anderer Klang gewählt oder geschlossen
    closePreview()
    throw e
  }
}

export function closePreview(): void {
  turn++
  const s = session
  session = null
  if (!s) return
  void s.engine.then((e) => e.dispose()).catch(() => undefined).then(() => s.ctx.close()).catch(() => undefined)
}
