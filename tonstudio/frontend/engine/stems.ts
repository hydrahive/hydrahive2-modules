// Rendert jede Spur einzeln, siehe stemPlan.ts. Ein Durchgang rechnet mehrere auf einmal, jede auf eigenen Ausgängen, und nur
// die Spuren, die dafür nötig sind. Abgegeben wird eine nach der anderen, der nächste Durchgang beginnt erst danach.
import { SENDS, type SendName } from "../edit/effectModel"
import type { Song, TrackGroup } from "../types"
import { Buses, mixOf } from "./buses"
import { lengthOf, playableSong, type RenderRange } from "./offline"
import { inOwnFrame } from "./offlineFrame"
import { firstQuarter, renderDesks, type Desk } from "./offlineMix"
import { decodedLimit, type SampleStore } from "./samples"
import { planStems, stemsAtOnce, withoutMaster, type StemPlan } from "./stemPlan"
import type { LoadBank } from "./types"

export interface Stem extends StemPlan {
  /** Platz in der Reihe und wie viele es werden */
  index: number
  count: number
  /** Links und rechts, alle Einzelspuren gleich lang. Gilt nur, bis `take` fertig ist: Wer es behält, hält den ganzen Durchgang im Speicher. */
  sides: Float32Array[]
}

export interface StemOptions {
  /** Wie bei `renderOffline`: Vorher `samples.missing` fragen, Fehlendes bleibt still. */
  samples?: SampleStore
  signal?: AbortSignal
  /** Anteil des Rechnens, 0 bis 1. Während `take` läuft, steht er still. */
  progress?: (share: number) => void
  /** Werte je Kanal, die in die Datei kommen: dieselbe Zahl wie beim Mix (`framesOf`). Ohne Angabe der ganze Bereich */
  frames?: number
  /** Einzelspuren je Durchgang, sonst so viele, wie auf das Gerät passen */
  atOnce?: number
}

/**
 * Ruft `take` für jede Einzelspur nacheinander auf und wartet jedes Mal darauf. Scheitert `take` oder bricht `signal` ab, ist
 * Schluss. `range` wie beim Mix, aber ohne den Zuschlag für den Limiter der Summe: Hier gibt es keinen, der verzögert.
 */
export async function renderStems(written: Song, range: RenderRange, loadBank: LoadBank, take: (stem: Stem) => Promise<void> | void, options: StemOptions = {}): Promise<void> {
  const { samples, signal, progress, frames = Infinity } = options
  const song = withoutMaster(await playableSong(written, samples))
  const plans = planStems(song), length = lengthOf(range)
  const atOnce = options.atOnce ?? stemsAtOnce(length, decodedLimit())
  for (let first = 0; first < plans.length; first += atOnce) {
    signal?.throwIfAborted()
    const some = plans.slice(first, first + atOnce)
    const share = (part: number) => progress?.((first + part * some.length) / plans.length)
    // Das Fenster bleibt, bis alle abgegeben sind. So braucht es keine zweite Fassung im Speicher.
    await inOwnFrame(async (realm) => {
      const ctx = new realm.OfflineAudioContext({ numberOfChannels: 2 * some.length, sampleRate: range.sampleRate, length })
      const sound = await renderDesks({ realm, ctx, song, range, loadBank, progress: share, samples, signal }, () => desksFor(ctx, song, some, range.from))
      share(1)
      for (const [i, plan] of some.entries()) {
        signal?.throwIfAborted()
        const sides = [0, 1].map((side) => sound.getChannelData(2 * i + side).subarray(0, frames))
        await take({ ...plan, index: first + i, count: plans.length, sides })
      }
    })
  }
}

/** Je Einzelspur ein eigener Mischweg mit ihrer Gruppe, eigenem Hall und Echo und zwei eigenen Ausgängen */
function desksFor(ctx: BaseAudioContext, song: Song, plans: readonly StemPlan[], from: number): Desk[] {
  const outputs = new ChannelMergerNode(ctx, { numberOfInputs: 2 * plans.length })
  outputs.connect(ctx.destination)
  const quarter = firstQuarter(song, from)
  // Chromium schaltet Filter und Echo ab, sobald keine Quelle mehr läuft, und kappt ihren Ausklang. Im Mix hält meist eine andere
  // Spur sie wach, hier diese Stille. Sie hat zwei Kanäle, denn auch ein Wechsel der Kanalzahl setzt einen Filter zurück.
  const silence = new ConstantSourceNode(ctx, { offset: 0 }), awake = new GainNode(ctx, { channelCount: 2, channelCountMode: "explicit" })
  silence.connect(awake)
  silence.start()
  return plans.map(({ group, trackIds }, i) => {
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 })
    for (const side of [0, 1]) split.connect(outputs, side, 2 * i + side)
    const buses = new Buses(ctx, split, mixOf({ ...song, groups: group ? [group] : [] }), quarter)
    if (group) awake.connect(buses.input(group.id))
    // Hall und Echo entstehen hier, nicht erst mit dem ersten Clip: Das Echo muss jeden Tempowechsel von Anfang an kennen.
    for (const name of SENDS) if ([group, ...song.tracks.filter((t) => trackIds.includes(t.id))].some((x) => x && usesSend(x, name))) awake.connect(buses.send(name))
    return { buses, trackIds: new Set(trackIds) }
  })
}

const usesSend = ({ sends, automation }: Pick<TrackGroup, "sends" | "automation">, name: SendName): boolean =>
  (sends?.[name] ?? 0) > 0 || !!automation?.some((c) => c.on && c.param === `sends.${name}`)
