// Baut die Klangwege eines Renders auf und rechnet ihn. Der Mix hat ein Pult mit allen Spuren, Einzelspuren haben je eines
// mit eigenen Ausgängen (stems.ts). Beide gehen durch dieselben Zeilen, sonst ergäbe die Summe nicht den Mix.
import { eventsFrom } from "../core/chase"
import { flattenSong } from "../core/flatten"
import { tempoClock } from "../core/time"
import type { AutomationOwner } from "../edit/automation"
import type { Song } from "../types"
import type { Buses } from "./buses"
import { assignChannels } from "./channelMap"
import { ClipTracks } from "./clipTracks"
import { addWorklet, loadLibrary } from "./library"
import type { RenderRange } from "./offline"
import { planClips } from "./offlineClips"
import { planCurves } from "./offlineCurves"
import { planDucks } from "./offlineDucks"
import { unlessAborted } from "./offlineFrame"
import { planPads } from "./offlinePads"
import { loadBanks, sequence, start, type Lane, type Synth } from "./offlineSynth"
import { PadPlayer } from "./padPlayer"
import { planTempo, quarterAt } from "./returns"
import type { SampleStore } from "./samples"
import { activeChains } from "./sidechain"
import { songTracks } from "./songTracks"
import { Strip } from "./strip"
import type { LoadBank } from "./types"

/** Mischweg und die Spuren, die hindurchgehen. Jede Spur gehört höchstens zu einem. */
export interface Desk {
  buses: Buses
  trackIds: ReadonlySet<string>
}

export interface RenderJob {
  realm: Window & typeof globalThis
  ctx: OfflineAudioContext
  /** Der ganze Song, auch wenn nur ein Teil der Spuren gerechnet wird: Kanäle, Solo und Auslöser hängen an allen. */
  song: Song
  range: RenderRange
  loadBank: LoadBank
  progress?: (share: number) => void
  samples?: SampleStore
  signal?: AbortSignal
}

const PROGRESS_MS = 200

/** Dauer einer Viertelnote am Anfang des Renders */
export const firstQuarter = ({ tempo_map: map }: Song, from: number): number => quarterAt(map, Math.floor(tempoClock(map).toTicks(from) + 1e-3))

/** `build` läuft erst, wenn die Worklets geladen sind: Ein Limiter braucht sie. Das Ergebnis gehört noch zum Fenster von `realm`. */
export async function renderDesks({ realm, ctx, song, range, loadBank, progress, samples, signal }: RenderJob, build: () => Desk[]): Promise<AudioBuffer> {
  const events = new Map(flattenSong(song).map((t) => [t.trackId, eventsFrom(t, range.from)]))
  const all = songTracks(song)
  const slots = assignChannels(all)
  const span = { from: range.from, length: ctx.length / range.sampleRate }
  await addWorklet(ctx)
  const { lib, core } = await loadLibrary()

  const desks = build()
  const deskOf = (id: string) => desks.find((d) => d.trackIds.has(id))
  const tracks = all.filter((t) => deskOf(t.id))
  const synths: Synth[] = []
  const strips = new Map<string, Strip>()
  // Spuren ohne Pult lösen nur aus. Sie enden hier, niemand hört sie.
  const nowhere = new GainNode(ctx)
  const clips = new ClipTracks(ctx, (group, id) => deskOf(id)?.buses.input(group) ?? nowhere, (name, id) => deskOf(id)?.buses.send(name) ?? nowhere)
  const timer = progress && setInterval(() => progress(Math.min(1, (ctx.currentTime * range.sampleRate) / ctx.length)), PROGRESS_MS)
  try {
    for (const instance of new Set(tracks.map((t) => slots.get(t.id)!.instance))) {
      const group = tracks.filter((t) => slots.get(t.id)!.instance === instance)
      const banks = await loadBanks(group, loadBank)
      signal?.throwIfAborted()
      const synth = new lib.WorkletSynthesizer(ctx, {
        eventsEnabled: false, audioNodeCreators: { worklet: (context, name, options) => new realm.AudioWorkletNode(context, name, options) },
      })
      synths.push(synth)
      const lanes = group.map((track): Lane => {
        const { channel } = slots.get(track.id)!
        const { buses } = deskOf(track.id)!
        const strip = new Strip(ctx, buses.input(track.group), { gainDb: track.gainDb, pan: track.pan, audible: !track.mute, effects: track.effects })
        strip.send(track.sends, buses.send, true, buses.gainDb(track.group))
        synth.connectChannel(strip.input, channel)
        strips.set(track.id, strip)
        return { track, channel, offset: banks.get(track.soundfont)!.bankOffset, events: events.get(track.id) ?? [] }
      })
      await start(synth, sequence(core, lanes, range), [...banks.values()])
    }
    for (const { buses } of desks) planTempo(buses, song.tempo_map, span.from, span.length)
    // Zuerst die Audiospuren: Seitenketten und Kurven brauchen ihre Kanalzüge.
    const triggers = triggersFor(song, desks)
    planClips(ctx, clips, { ...song, tracks: song.tracks.filter((t) => deskOf(t.id) || triggers.has(t.id)) }, samples, span.from, span.length)
    const stripOf = (id: string) => strips.get(id) ?? clips.strip(id)
    const tap = (id: string) => clips.tap(id)
    planDucks(ctx, song, events, ({ kind, id }) => (kind === "track" && deskOf(id) ? stripOf(id)?.duck ?? null : null), tap, span)
    // Dieselbe Gruppe kann in mehreren Pulten stehen, je Pult mit eigenem Zug.
    for (const { buses } of desks) planDucks(ctx, song, events, ({ kind, id }) => (kind === "group" ? buses.duck(id) : null), tap, span)
    planCurves(ctx, song, [
      (owner) => (owner.kind === "track" ? stripOf(owner.id) : null),
      ...desks.map(({ buses }) => (owner: AutomationOwner) => (owner.kind === "track" ? null : buses.strip(owner.kind === "group" ? owner.id : undefined))),
    ], span.from, span.length)
    const pads = new PadPlayer(ctx, (id) => strips.get(id)?.input ?? null, (source) => samples?.get(source))
    pads.setSong(song)
    planPads(ctx, pads, new Map([...events].filter(([id]) => strips.has(id))), span.from, span.length, range.end)
    signal?.throwIfAborted()
    return await unlessAborted(ctx.startRendering(), signal)
  } finally {
    clearInterval(timer)
    for (const synth of synths) synth.destroy()
  }
}

/** Audiospuren, deren Pegel eine Spur oder Gruppe dieser Pulte leiser macht. Noten lösen ohne Klang aus. */
function triggersFor(song: Song, desks: readonly Desk[]): Set<string> {
  const here = ({ kind, id }: { kind: "track" | "group"; id: string }) => desks.some((d) => (kind === "track" ? d.trackIds.has(id) : d.buses.duck(id) !== null))
  return new Set(activeChains(song).filter(({ channel, source }) => source.kind === "audio" && here(channel)).map(({ source }) => source.id))
}
