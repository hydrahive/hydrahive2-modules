// Vom Gerät zur Spur: Wer zuhört, bekommt Gespieltes mit der Uhrzeit des AudioContext. Gehaltene Tasten zählt diese
// Stelle mit, damit nichts hängen bleibt, wenn ein Gerät mitten im Ton verschwindet.
import type { PlayEvent } from "../record/playEvents"
import { attachDevices, useMidi, type MidiDevice } from "./access"
import { turnKnob } from "./knobs"
import { learnFrom, targetOf } from "./learn"
import { parseMidi, type MidiMessage } from "./messages"
import { accepts, sourceOf, useSources } from "./sources"

export interface Listener {
  trackId: string
  /** Uhr der Seite (ms) → Uhr des AudioContext (s), siehe clock.ts */
  clock(stamp: number): number
  play(event: PlayEvent): void
}

/** Was ein Gerät auf einem Kanal gerade hält */
interface Hand {
  deviceId: string
  keys: Set<number>
  /** Getretene Pedale (CC 64 und 66) */
  pedals: Set<number>
  bent: boolean
}
interface Ear extends Listener { hands: Map<string, Hand> }

const PEDALS = [64, 66]
const BEND_CENTER = 8192

const ears = new Set<Ear>()
/** Laufender Status je Gerät */
const running = new Map<string, number>()

/** Hört für eine Spur zu, mit ihrer Auswahl aus sources.ts. Liefert die Funktion zum Aufhören, sie lässt alle Tasten los. */
export function listen(listener: Listener): () => void {
  const ear: Ear = { ...listener, hands: new Map() }
  ears.add(ear)
  return () => {
    if (ears.delete(ear)) letGo(ear)
  }
}

function handOf(ear: Ear, deviceId: string, channel: number): Hand {
  const key = `${channel} ${deviceId}`
  let hand = ear.hands.get(key)
  if (!hand) ear.hands.set(key, hand = { deviceId, keys: new Set(), pedals: new Set(), bent: false })
  return hand
}

function releaseKey(ear: Ear, hand: Hand, pitch: number, time: number): void {
  // Nie gedrückt, etwa schon vor dem Zuhören, oder ein zweites Gerät hält denselben Ton noch.
  if (!hand.keys.delete(pitch) || [...ear.hands.values()].some((h) => h.keys.has(pitch))) return
  ear.play({ type: "off", pitch, time })
}

function hear(ear: Ear, device: MidiDevice, { channel, event }: MidiMessage): void {
  if (event.type === "cc") {
    const target = targetOf(device, channel, event.controller)
    if (target?.kind === "cc") event = { ...event, controller: target.controller }
    else if (target) return turnKnob(ear.trackId, target.kind, event.value)          // gehört zur Spur, nicht in die Aufnahme
  }
  const hand = handOf(ear, device.id, channel)
  const time = ear.clock(event.time)
  if (event.type === "release") {
    for (const pitch of [...hand.keys]) releaseKey(ear, hand, pitch, time)
    return
  }
  if (event.type === "off") return releaseKey(ear, hand, event.pitch, time)
  if (event.type === "on") hand.keys.add(event.pitch)
  if (event.type === "bend") hand.bent = event.value !== BEND_CENTER
  if (event.type === "cc" && PEDALS.includes(event.controller)) {
    if (event.value >= 64) hand.pedals.add(event.controller)
    else hand.pedals.delete(event.controller)
  }
  ear.play({ ...event, time })
}

/** Lässt Tasten, Pedale und Tonhöhenrad los, eines Geräts oder aller. */
function letGo(ear: Ear, deviceId?: string): void {
  const time = ear.clock(performance.now())
  for (const [key, hand] of [...ear.hands]) {
    if (deviceId !== undefined && hand.deviceId !== deviceId) continue
    for (const pitch of [...hand.keys]) releaseKey(ear, hand, pitch, time)
    for (const controller of hand.pedals) ear.play({ type: "cc", controller, value: 0, time })
    if (hand.bent) ear.play({ type: "bend", value: BEND_CENTER, time })
    ear.hands.delete(key)
  }
}

function message(device: MidiDevice, bytes: Uint8Array, stamp: number): void {
  const parsed = parseMidi(bytes, stamp, running.get(device.id))
  running.set(device.id, parsed.running)
  const { devices } = useMidi.getState()
  for (const m of parsed.messages) {
    if (m.event.type === "cc" && learnFrom(device, m.channel, m.event.controller)) continue
    for (const ear of [...ears]) if (accepts(sourceOf(ear.trackId), device.id, m.channel, devices)) hear(ear, device, m)
  }
}

attachDevices({
  message,
  gone(deviceId) {
    running.delete(deviceId)
    for (const ear of [...ears]) letGo(ear, deviceId)
  },
})

// Andere Auswahl mitten im Ton: Das Loslassen käme beim neuen Gerät oder Kanal nie an.
useSources.subscribe(({ sources }, { sources: before }) => {
  for (const ear of [...ears]) if (sources[ear.trackId] !== before[ear.trackId]) letGo(ear)
})
