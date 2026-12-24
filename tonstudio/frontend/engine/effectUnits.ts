// Die fünf Effekte eines Kanalzugs aus eingebauten Web-Audio-Bausteinen. Neue Werte gleiten, nichts knackt.
import type { AllEffects, EffectName } from "../edit/effectModel"
import type { Control, Read } from "./controls"
import { Dial } from "./gain"

export interface Unit {
  input: AudioNode
  output: AudioNode
  nodes: AudioNode[]
  /** Felder heißen wie in `RANGES`, beim EQ mit Band davor: `low.freq` */
  controls: Control<string>[]
}
export const fieldOf = (values: object, path: string): number => path.split(".").reduce<unknown>((v, name) => (v as Record<string, unknown>)[name], values) as number
/** Ein Regler am Baustein. Sein Anfangswert steht dort schon. */
function control(ctx: BaseAudioContext, param: AudioParam, start: object, keys: string[], value: (read: Read<string>) => number = (read) => read(keys[0])): Control<string> {
  return { dial: new Dial(ctx, param, value((key) => fieldOf(start, key))), keys, value }
}
type Build<E extends EffectName> = (ctx: BaseAudioContext, values: AllEffects[E]) => Unit

const chain = (...nodes: AudioNode[]): void => { nodes.reduce((from, to) => from.connect(to)) }

/** Güte: Hoch- und Tiefpass erwarten sie in dB, der Bandpass als Zahl. */
const quality = ({ type, q }: Pick<AllEffects["filter"], "type" | "q">) => (type === "bandpass" ? q : 20 * Math.log10(q))
/** Eine andere Art baut die Kette neu, siehe effectChain.ts. */
const filter: Build<"filter"> = (ctx, start) => {
  const node = new BiquadFilterNode(ctx, { type: start.type, frequency: start.freq, Q: quality(start) })
  const { type } = start
  return { input: node, output: node, nodes: [node], controls: [control(ctx, node.frequency, start, ["freq"]), control(ctx, node.Q, start, ["q"], (read) => quality({ type, q: read("q") }))] }
}

const eq: Build<"eq"> = (ctx, start) => {
  const band = (name: string, type: BiquadFilterType, { freq, gain_db, q }: { freq: number; gain_db: number; q?: number }) => {
    const node = new BiquadFilterNode(ctx, { type, frequency: freq, gain: gain_db, ...(q !== undefined && { Q: q }) })
    const own = (param: AudioParam, field: string) => control(ctx, param, start, [`${name}.${field}`])
    return { node, controls: [own(node.frequency, "freq"), own(node.gain, "gain_db"), ...(q !== undefined ? [own(node.Q, "q")] : [])] }
  }
  const bands = [band("low", "lowshelf", start.low), band("low_mid", "peaking", start.low_mid), band("high_mid", "peaking", start.high_mid), band("high", "highshelf", start.high)]
  const nodes = bands.map((b) => b.node)
  chain(...nodes)
  return { input: nodes[0], output: nodes[3], nodes, controls: bands.flatMap((b) => b.controls) }
}

/**
 * Der Kompressor des Browsers hebt von sich aus an, um 60 % dessen, was er bei 0 dB wegnähme. Das nehmen wir zurück: Leises
 * bleibt, wie es ist, und die Aufholverstärkung stellt der Nutzer. Sein Vorausblick verzögert die Spur um rund 6 ms.
 */
const makeup = ({ threshold_db, ratio, gain_db }: Pick<AllEffects["compressor"], "threshold_db" | "ratio" | "gain_db">) => 10 ** ((gain_db + 0.6 * threshold_db * (1 - 1 / ratio)) / 20)
const compressor: Build<"compressor"> = (ctx, start) => {
  const node = new DynamicsCompressorNode(ctx, { threshold: start.threshold_db, ratio: start.ratio, knee: 0, attack: start.attack_ms / 1000, release: start.release_ms / 1000 })
  const level = new GainNode(ctx, { gain: makeup(start) })
  node.connect(level)
  return {
    input: node, output: level, nodes: [node, level],
    controls: [
      control(ctx, node.threshold, start, ["threshold_db"]), control(ctx, node.ratio, start, ["ratio"]),
      control(ctx, node.attack, start, ["attack_ms"], (read) => read("attack_ms") / 1000), control(ctx, node.release, start, ["release_ms"], (read) => read("release_ms") / 1000),
      control(ctx, level.gain, start, ["threshold_db", "ratio", "gain_db"], (read) => makeup({ threshold_db: read("threshold_db"), ratio: read("ratio"), gain_db: read("gain_db") })),
    ],
  }
}

/** Der Verzerrer kennt nur Werte von −1 bis 1. Davor wird verkleinert, die Kurve reicht dafür bis zum SPAN-Fachen. */
const SPAN = 8
const curve = (f: (x: number) => number) => Float32Array.from({ length: 4097 }, (_, i) => f((i / 2048 - 1) * SPAN))
let curves: { bent: Float32Array<ArrayBuffer>; straight: Float32Array<ArrayBuffer> } | null = null
/** Halb so viel leiser, wie er antreibt: Übliche Pegel bleiben ungefähr gleich laut. */
const driveOut = ({ drive_db, mix, gain_db }: Pick<AllEffects["distortion"], "drive_db" | "mix" | "gain_db">) => mix * 10 ** ((gain_db - drive_db / 2) / 20)
const distortion: Build<"distortion"> = (ctx, start) => {
  curves ??= { bent: curve(Math.tanh), straight: curve((x) => x) }
  const driveIn = (db: number) => 10 ** (db / 20) / SPAN
  const clean = ({ mix, gain_db }: Pick<AllEffects["distortion"], "mix" | "gain_db">) => (1 - mix) * 10 ** (gain_db / 20)
  const input = new GainNode(ctx), output = new GainNode(ctx)
  const drive = new GainNode(ctx, { gain: driveIn(start.drive_db) }), bent = new WaveShaperNode(ctx, { curve: curves.bent, oversample: "2x" })
  const tone = new BiquadFilterNode(ctx, { type: "lowpass", frequency: start.tone_hz, Q: 20 * Math.log10(Math.SQRT1_2) }), wet = new GainNode(ctx, { gain: driveOut(start) })
  // Das Überabtasten verzögert. Der saubere Anteil geht deshalb durch denselben Baustein mit gerader Kurve, sonst löschten
  // sich beide teilweise aus.
  const small = new GainNode(ctx, { gain: 1 / SPAN }), straight = new WaveShaperNode(ctx, { curve: curves.straight, oversample: "2x" }), dry = new GainNode(ctx, { gain: clean(start) })
  chain(input, drive, bent, tone, wet, output)
  chain(input, small, straight, dry, output)
  return {
    input, output, nodes: [input, drive, bent, tone, wet, small, straight, dry, output],
    controls: [
      control(ctx, drive.gain, start, ["drive_db"], (read) => driveIn(read("drive_db"))), control(ctx, tone.frequency, start, ["tone_hz"]),
      control(ctx, wet.gain, start, ["drive_db", "mix", "gain_db"], (read) => driveOut({ drive_db: read("drive_db"), mix: read("mix"), gain_db: read("gain_db") })),
      control(ctx, dry.gain, start, ["mix", "gain_db"], (read) => clean({ mix: read("mix"), gain_db: read("gain_db") })),
    ],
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
    return { delay, depth, control: control(ctx, depth.gain, start, ["depth_ms"], (read) => (sign * read("depth_ms")) / 1000) }
  })
  chain(input, dry, output)
  chain(input, split)
  chain(merge, wet, output)
  wave.start()
  return {
    input, output, nodes: [input, dry, split, wave, ...sides.flatMap((s) => [s.delay, s.depth]), merge, wet, output],
    controls: [
      control(ctx, wave.frequency, start, ["rate_hz"]), control(ctx, dry.gain, start, ["mix"], (read) => share(read("mix"))[0]), control(ctx, wet.gain, start, ["mix"], (read) => share(read("mix"))[1]),
      ...sides.map((s) => s.control),
    ],
  }
}

export const UNITS: { [E in EffectName]: Build<E> } = { filter, eq, compressor, distortion, chorus }
