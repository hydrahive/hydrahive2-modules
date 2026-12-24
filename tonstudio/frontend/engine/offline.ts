// Rendert einen Song ohne Wiedergabe, mit demselben Ablauf, denselben Kanälen, Kanalzügen, Gruppen und Summe wie live.
// Im OfflineAudioContext kommen Nachrichten an den Worklet nicht zuverlässig an. Alles, auch Instrument und Schlagzeug,
// steht deshalb in der MIDI-Folge, und je Instanz gibt es genau einen Aufruf: `startOfflineRender`.
import type { Song } from "../types"
import { Buses, mixOf } from "./buses"
import { inOwnFrame, ownCopy } from "./offlineFrame"
import { firstQuarter, renderDesks } from "./offlineMix"
import { keepPads, type SampleStore } from "./samples"
import type { LoadBank } from "./types"

export interface RenderRange {
  /** Sekunden ab Songanfang. Der Ausklang nach `to` wird abgeschnitten, wer ihn will, setzt `to` später (Hall und Echo: `tailSeconds`). */
  from: number
  to: number
  sampleRate: number
  /** Songende in Sekunden, wenn `to` dahinter liegt: Lange Samples blenden dann aus wie beim Abspielen. */
  end?: number
}

/** Zahl der Werte je Kanal */
export const lengthOf = ({ from, to, sampleRate }: RenderRange): number => Math.max(1, Math.round((to - from) * sampleRate))

/** Lädt die eigenen Samples. Danach steht im Song nur noch, was sich spielen lässt. */
export async function playableSong(written: Song, samples?: SampleStore): Promise<Song> {
  await samples?.load(written)
  return samples ? samples.playable(written) : keepPads(written, () => false)
}

/**
 * Anders als live gibt es keinen Ersatzklang: Fehlt eine Klangbank, bricht das Rendern ab. Fehlt ein eigenes Sample, klingt
 * wie live die Klangbank, und ein Audio-Clip ohne Datei bleibt still. Wer das nicht will, fragt vorher `samples.missing`.
 * `signal` bricht ab: Das Versprechen scheitert sofort, das Rechnen endet mit dem eigenen Fenster.
 */
export const renderOffline = (written: Song, range: RenderRange, loadBank: LoadBank, progress?: (share: number) => void, samples?: SampleStore, signal?: AbortSignal): Promise<AudioBuffer> =>
  inOwnFrame(async (realm) => {
    const song = await playableSong(written, samples)
    signal?.throwIfAborted()
    const ctx = new realm.OfflineAudioContext({ numberOfChannels: 2, sampleRate: range.sampleRate, length: lengthOf(range) })
    const desks = () => [{ buses: new Buses(ctx, ctx.destination, mixOf(song), firstQuarter(song, range.from)), trackIds: new Set(song.tracks.map((t) => t.id)) }]
    return ownCopy(await renderDesks({ realm, ctx, song, range, loadBank, progress, samples, signal }, desks))
  })
