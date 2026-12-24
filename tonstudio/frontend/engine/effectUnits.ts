// Die fünf Effekte eines Kanalzugs aus eingebauten Web-Audio-Bausteinen. Neue Werte gleiten, nichts knackt.
import type { AllEffects, EffectName } from "../edit/effectModel"
import { dial } from "./gain"

export interface Unit<E extends EffectName = EffectName> {
  input: AudioNode
  output: AudioNode
  nodes: AudioNode[]
  set(values: AllEffects[E]): void
}
type Build<E extends EffectName> = (ctx: BaseAudioContext, values: AllEffects[E]) => Unit<E>

const chain = (...nodes: AudioNode[]): void => { nodes.reduce((from, to) => from.connect(to)) }

/** Güte: Hoch- und Tiefpass erwarten sie in dB, der Bandpass als Zahl. */
const quality = ({ type, q }: AllEffects["filter"]) => (type === "bandpass" ? q : 20 * Math.log10(q))
/** Eine andere Art baut die Kette neu, siehe effectChain.ts. */
const filter: Build<"filter"> = (ctx, start) => {
  const node = new BiquadFilterNode(ctx, { type: start.type, frequency: start.freq, Q: quality(start) })
  const [freq, q] = [dial(ctx, node.frequency, start.freq), dial(ctx, node.Q, quality(start))]
  return { input: node, output: node, nodes: [node], set: (v) => { freq(v.freq); q(quality(v)) } }
}

const eq: Build<"eq"> = (ctx, start) => {
  const band = (type: BiquadFilterType, { freq, gain_db, q }: { freq: number; gain_db: number; q?: number }) => {
    const node = new BiquadFilterNode(ctx, { type, frequency: freq, gain: gain_db, ...(q !== undefined && { Q: q }) })
    const dials = [dial(ctx, node.frequency, freq), dial(ctx, node.gain, gain_db), dial(ctx, node.Q, q ?? 1)]
    return { node, set: (v: { freq: number; gain_db: number; q?: number }) => { dials[0](v.freq); dials[1](v.gain_db); dials[2](v.q ?? 1) } }
  }
  const [low, lowMid, highMid, high] = [band("lowshelf", start.low), band("peaking", start.low_mid), band("peaking", start.high_mid), band("highshelf", start.high)]
  const nodes = [low, lowMid, highMid, high].map((b) => b.node)
  chain(...nodes)
  return { input: nodes[0], output: nodes[3], nodes, set: (v) => { low.set(v.low); lowMid.set(v.low_mid); highMid.set(v.high_mid); high.set(v.high) } }
}

/**
 * Der Kompressor des Browsers hebt von sich aus an, um 60 % dessen, was er bei 0 dB wegnähme. Das nehmen wir zurück: Leises
 * bleibt, wie es ist, und die Aufholverstärkung stellt der Nutzer. Sein Vorausblick verzögert die Spur um rund 6 ms.
 */
const makeup = ({ threshold_db, ratio, gain_db }: AllEffects["compressor"]) => 10 ** ((gain_db + 0.6 * threshold_db * (1 - 1 / ratio)) / 20)
const compressor: Build<"compressor"> = (ctx, start) => {
  const node = new DynamicsCompressorNode(ctx, { threshold: start.threshold_db, ratio: start.ratio, knee: 0, attack: start.attack_ms / 1000, release: start.release_ms / 1000 })
  const level = new GainNode(ctx, { gain: makeup(start) })
  node.connect(level)
  const [threshold, ratio, attack, release, gain] = [
    dial(ctx, node.threshold, start.threshold_db), dial(ctx, node.ratio, start.ratio), dial(ctx, node.attack, start.attack_ms / 1000),
    dial(ctx, node.release, start.release_ms / 1000), dial(ctx, level.gain, makeup(start)),
  ]
  return {
    input: node, output: level, nodes: [node, level],
    set: (v) => { threshold(v.threshold_db); ratio(v.ratio); attack(v.attack_ms / 1000); release(v.release_ms / 1000); gain(makeup(v)) },
  }
}

/** Der Verzerrer kennt nur Werte von −1 bis 1. Davor wird verkleinert, die Kurve reicht dafür bis zum SPAN-Fachen. */
const SPAN = 8
const curve = (f: (x: number) => number) => Float32Array.from({ length: 4097 }, (_, i) => f((i / 2048 - 1) * SPAN))
let curves: { bent: Float32Array<ArrayBuffer>; straight: Float32Array<ArrayBuffer> } | null = null
/** Halb so viel leiser, wie er antreibt: Übliche Pegel bleiben ungefähr gleich laut. */
const driveOut = ({ drive_db, mix, gain_db }: AllEffects["distortion"]) => mix * 10 ** ((gain_db - drive_db / 2) / 20)
const distortion: Build<"distortion"> = (ctx, start) => {
  curves ??= { bent: curve(Math.tanh), straight: curve((x) => x) }
  const driveIn = (db: number) => 10 ** (db / 20) / SPAN
  const clean = ({ mix, gain_db }: AllEffects["distortion"]) => (1 - mix) * 10 ** (gain_db / 20)
  const input = new GainNode(ctx), output = new GainNode(ctx)
  const drive = new GainNode(ctx, { gain: driveIn(start.drive_db) }), bent = new WaveShaperNode(ctx, { curve: curves.bent, oversample: "2x" })
  const tone = new BiquadFilterNode(ctx, { type: "lowpass", frequency: start.tone_hz, Q: 20 * Math.log10(Math.SQRT1_2) }), wet = new GainNode(ctx, { gain: driveOut(start) })
  // Das Überabtasten verzögert. Der saubere Anteil geht deshalb durch denselben Baustein mit gerader Kurve, sonst löschten
  // sich beide teilweise aus.
  const small = new GainNode(ctx, { gain: 1 / SPAN }), straight = new WaveShaperNode(ctx, { curve: curves.straight, oversample: "2x" }), dry = new GainNode(ctx, { gain: clean(start) })
  chain(input, drive, bent, tone, wet, output)
  chain(input, small, straight, dry, output)
  const dials = [dial(ctx, drive.gain, driveIn(start.drive_db)), dial(ctx, tone.frequency, start.tone_hz), dial(ctx, wet.gain, driveOut(start)), dial(ctx, dry.gain, clean(start))]
  return {
    input, output, nodes: [input, drive, bent, tone, wet, small, straight, dry, output],
    set: (v) => { dials[0](driveIn(v.drive_db)); dials[1](v.tone_hz); dials[2](driveOut(v)); dials[3](clean(v)) },
  }
}

/** Mittlere Verzögerung. Größer als der größte Hub, sonst liefe sie ins Leere. */
const CHORUS_S = 0.012
const chorus: Build<"chorus"> = (ctx, start) => {
  // Immer zwei Kanäle: Links und rechts schwingen gegenläufig, auch ein Klang aus der Mitte wird so breit.
  const input = new GainNode(ctx, { channelCount: 2, channelCountMode: "explicit" }), output = new GainNode(ctx)
  const share = (mix: number) => [Math.cos((mix * Math.PI) / 2), Math.sin((mix * Math.PI) / 2)]
  const [a, b] = share(start.mix)
  const dry = new GainNode(ctx, { gain: a }), wet = new GainNode(ctx, { gain: b })
  const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 }), merge = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
  const wave = new OscillatorNode(ctx, { frequency: start.rate_hz })
  const sides = [1, -1].map((sign, side) => {
    const delay = new DelayNode(ctx, { delayTime: CHORUS_S, maxDelayTime: 0.03 }), depth = new GainNode(ctx, { gain: (sign * start.depth_ms) / 1000 })
    wave.connect(depth).connect(delay.delayTime)
    split.connect(delay, side)
    delay.connect(merge, 0, side)
    return { delay, depth, set: dial(ctx, depth.gain, (sign * start.depth_ms) / 1000), sign }
  })
  chain(input, dry, output)
  chain(input, split)
  chain(merge, wet, output)
  wave.start()
  const [rate, dryTo, wetTo] = [dial(ctx, wave.frequency, start.rate_hz), dial(ctx, dry.gain, a), dial(ctx, wet.gain, b)]
  return {
    input, output, nodes: [input, dry, split, wave, ...sides.flatMap((s) => [s.delay, s.depth]), merge, wet, output],
    set: (v) => {
      const [d, w] = share(v.mix)
      rate(v.rate_hz); dryTo(d); wetTo(w)
      for (const s of sides) s.set((s.sign * v.depth_ms) / 1000)
    },
  }
}

export const UNITS: { [E in EffectName]: Build<E> } = { filter, eq, compressor, distortion, chorus }
