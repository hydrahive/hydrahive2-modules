// Echo des Songs im Takt. Springt das Tempo oder der Notenwert, oder wechselt Ping-Pong, übernimmt ein neues Echo alles, was
// ab da klingt, und das alte klingt in seinem Abstand aus. Läuft das Tempo langsam, gleitet der Abstand mit.
import { ECHO_NOTES, type AllReturns } from "../edit/effectModel"
import { dbToGain, dial, FADED_MS, isOffline, ramp, RAMP_S } from "./gain"

type Values = AllReturns["echo"]
/** Werte, die der Browser auf einmal rechnet */
const BLOCK = 128
/** Längster Abstand. Bei sehr langsamem Tempo wird er halbiert, bis er passt: So bleibt er im Takt. */
const MAX_S = 12
/** Ab dieser Änderung gilt es als Sprung */
const JUMP = 1.03
/** So lange gleitet der Abstand. Schneller hörte man, wie sich die Tonhöhe ändert. */
const GLIDE_S = 0.3
/** Beim Rendern kommen Rampen schon in Schritten von 0,1 s (`planTempo`). */
const OFFLINE_GLIDE_S = 0.1
/** So viele Echos klingen höchstens nebeneinander aus. Danach gleitet auch ein Sprung, sonst sammelten sie sich bei dauernd neuem Tempo an. */
const MAX_LEAVING = 8

export function echoSeconds(note: Values["note"], quarter: number): number {
  let seconds = ECHO_NOTES[note] * quarter
  while (seconds > MAX_S) seconds /= 2
  return seconds
}
/** Sekunden, bis das Echo um 60 dB leiser ist, der erste Einwurf zählt mit */
export const echoTail = (feedback: number, seconds: number): number => seconds * (1 + (feedback > 0 ? Math.log(0.001) / Math.log(feedback) : 0))

interface Voice {
  gate: GainNode
  out: GainNode
  /** Ab dieser Uhrzeit bekommt es Klang */
  from: number
  delays: DelayNode[]
  /** So viel kürzer als der Abstand ist jede Verzögerung */
  less: number[]
  nodes: AudioNode[]
  seconds: number
  ping_pong: boolean
  set(values: Values): void
}

export class Echo {
  readonly input: GainNode
  private readonly ctx: BaseAudioContext
  private readonly level: GainNode
  private readonly loud: (gain: number) => void
  private values: Values
  private quarter: number
  private voice: Voice
  /** Was ausklingt, bis zu welcher Uhrzeit, und live der Zeitgeber zum Aufräumen */
  private readonly leaving = new Map<Voice, { until: number; timer?: ReturnType<typeof setTimeout> }>()

  constructor(ctx: BaseAudioContext, output: AudioNode, values: Values, quarter: number) {
    this.ctx = ctx
    this.values = values
    this.quarter = quarter
    this.input = new GainNode(ctx, { channelCount: 2, channelCountMode: "explicit" })
    this.level = new GainNode(ctx, { gain: dbToGain(values.gain_db) })
    this.loud = dial(ctx, this.level.gain, dbToGain(values.gain_db))
    this.level.connect(output)
    this.voice = this.build(1)
  }

  set(values: Values): void {
    this.values = values
    this.loud(dbToGain(values.gain_db))
    for (const voice of [...this.leaving.keys(), this.voice]) voice.set(values)
    this.adapt(this.ctx.currentTime)
  }

  /** Dauer einer Viertelnote ab der Uhrzeit `at`, am besten kurz voraus: Ein Ton genau auf dem Wechsel gehört schon zum neuen Echo. Beim Rendern der Reihe nach für den ganzen Song aufrufen. */
  tempo(quarter: number, at = this.ctx.currentTime): void {
    if (quarter === this.quarter) return
    this.quarter = quarter
    this.adapt(at)
  }

  private adapt(at: number): void {
    const { voice } = this
    const seconds = echoSeconds(this.values.note, this.quarter)
    const turned = voice.ping_pong !== this.values.ping_pong
    if (seconds === voice.seconds && !turned) return
    const ratio = seconds / voice.seconds
    const offline = isOffline(this.ctx)
    if (!turned && ((ratio < JUMP && ratio > 1 / JUMP) || this.crowded(at))) {
      // Live sofort: Ein Gleiten, das erst noch kommt, würde der nächste Schritt einer Rampe wieder löschen.
      const start = offline ? at : this.ctx.currentTime
      voice.delays.forEach(({ delayTime }, i) => {
        if (!offline) delayTime.cancelScheduledValues(start)
        // Beim Rendern liegt `at` in der Zukunft, dort gilt der zuletzt geplante Wert.
        delayTime.setValueAtTime(offline ? voice.seconds - voice.less[i] : delayTime.value, start)
        delayTime.linearRampToValueAtTime(seconds - voice.less[i], start + (offline ? OFFLINE_GLIDE_S : GLIDE_S))
      })
      voice.seconds = seconds
      return
    }
    // Das älteste, das noch klingt. Was schon endet, bekäme sonst nur immer neue Frist.
    if (this.crowded(at)) this.quit([...this.leaving].find(([, { until }]) => until > at)![0])
    // Die Überblendung endet auf dem Wechsel, sonst ginge der Anschlag eines Tons genau darauf ins alte Echo.
    const start = Math.max(this.ctx.currentTime, at - RAMP_S)
    this.voice = (offline && this.reuse(start, seconds)) || this.build(0)
    this.voice.from = start
    this.fade(this.voice.gate.gain, 0, 1, start)
    voice.gate.gain.cancelScheduledValues(start)
    this.fade(voice.gate.gain, voice.from < start ? 1 : 0, 0, start)
    const until = start + echoTail(this.values.feedback, voice.seconds) + 0.5
    this.leaving.set(voice, { until, ...(!offline && { timer: setTimeout(() => this.quit(voice), (until - this.ctx.currentTime) * 1000) }) })
  }

  /** Klingen zu dieser Uhrzeit schon so viele aus, wie es höchstens sein sollen? */
  private crowded(at: number): boolean {
    return [...this.leaving.values()].filter(({ until }) => until > at).length >= MAX_LEAVING
  }

  /** Beim Rendern räumt kein Zeitgeber auf. Ein verklungenes Echo spielt dort noch einmal, sonst kostete jeder Wechsel Speicher. */
  private reuse(at: number, seconds: number): Voice | undefined {
    const free = [...this.leaving].find(([, { until }]) => until <= at)?.[0]
    if (!free) return undefined
    this.leaving.delete(free)
    free.delays.forEach(({ delayTime }, i) => delayTime.setValueAtTime(seconds - free.less[i], at))
    free.seconds = seconds
    return free
  }

  private fade(gain: AudioParam, from: number, to: number, at: number): void {
    gain.setValueAtTime(from, at)
    gain.linearRampToValueAtTime(to, at + RAMP_S)
  }

  /** Blendet aus, was noch klingt, und räumt auf. Nur live. */
  private quit(voice: Voice): void {
    clearTimeout(this.leaving.get(voice)?.timer)
    ramp(this.ctx, voice.out.gain, 0)
    this.leaving.set(voice, { until: 0, timer: setTimeout(() => { this.leaving.delete(voice); this.drop(voice) }, FADED_MS) })
  }

  /**
   * Gerade: Jede Seite hat ihre eigene Schleife. Ping-Pong: Alles beginnt links, eine Schleife geht über beide Seiten.
   * Eine Schleife kostet im Browser einen Rechenblock zusätzlich. Damit das Echo im Takt bleibt, ist eine Verzögerung darin
   * um diesen Block kürzer, und in der geraden Schleife holt ihn der Ausgang nach.
   */
  private build(open: number): Voice {
    const { ctx, values } = this
    const { ping_pong } = values
    const seconds = echoSeconds(values.note, this.quarter)
    const block = BLOCK / ctx.sampleRate
    const gate = new GainNode(ctx, { gain: open }), merge = new ChannelMergerNode(ctx, { numberOfInputs: 2 }), out = new GainNode(ctx)
    const less = ping_pong ? [0, block] : [block, block]
    const delays = less.map((minus) => new DelayNode(ctx, { delayTime: seconds - minus, maxDelayTime: MAX_S * JUMP }))
    const damps = [0, 1].map(() => new BiquadFilterNode(ctx, { type: "lowpass", frequency: values.damping_hz, Q: 20 * Math.log10(Math.SQRT1_2) }))
    const backs = [0, 1].map(() => new GainNode(ctx, { gain: values.feedback }))
    const more: AudioNode[] = []
    this.input.connect(gate)
    if (ping_pong) {
      const mono = new GainNode(ctx, { channelCount: 1, channelCountMode: "explicit" })
      gate.connect(mono).connect(delays[0])
      more.push(mono)
    } else {
      const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 })
      gate.connect(split)
      delays.forEach((delay, side) => split.connect(delay, side))
      more.push(split)
    }
    delays.forEach((delay, side) => {
      delay.connect(damps[side]).connect(backs[side]).connect(delays[ping_pong ? 1 - side : side])
      if (ping_pong) return void delay.connect(merge, 0, side)
      const late = new DelayNode(ctx, { delayTime: block, maxDelayTime: 0.1 })
      delay.connect(late).connect(merge, 0, side)
      more.push(late)
    })
    merge.connect(out).connect(this.level)
    const updates = [...damps.map((d) => { const to = dial(ctx, d.frequency, values.damping_hz); return (v: Values) => to(v.damping_hz) }),
      ...backs.map((g) => { const to = dial(ctx, g.gain, values.feedback); return (v: Values) => to(v.feedback) })]
    return {
      gate, out, from: 0, delays, less, seconds, ping_pong, nodes: [gate, ...more, ...delays, ...damps, ...backs, merge, out],
      set: (v) => updates.forEach((u) => u(v)),
    }
  }

  private drop(voice: Voice): void {
    this.input.disconnect(voice.gate)
    for (const node of voice.nodes) node.disconnect()
  }

  dispose(): void {
    for (const { timer } of this.leaving.values()) clearTimeout(timer)
    for (const voice of [...this.leaving.keys(), this.voice]) this.drop(voice)
    this.leaving.clear()
    this.input.disconnect()
    this.level.disconnect()
  }
}
