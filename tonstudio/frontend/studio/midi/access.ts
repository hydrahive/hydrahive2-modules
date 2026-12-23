// Zugriff auf MIDI-Geräte (Web MIDI, ohne SysEx) und die Liste der Eingänge. Gefragt wird erst nach einem Klick.
import { create } from "zustand"
import { noControls, oneLine } from "../../midi/text"

/**
 * `off`: noch nicht gefragt oder ausgeschaltet. `denied`: Nutzer oder Browser lehnen ab. `insecure`: Seite ohne HTTPS.
 * `unsupported`: Der Browser kennt Web MIDI nicht, oder das System gibt es nicht her (`broken`).
 */
export type MidiState = "off" | "asking" | "ready" | "denied" | "unsupported" | "insecure"

export interface MidiDevice {
  id: string
  /** Fremdtext vom Gerät, gesäubert. Kann leer sein. */
  name: string
  /** Ein anderes Programm hält das Gerät, es kommt nichts an. */
  busy: boolean
}

interface MidiAccessState {
  state: MidiState
  /** Der Browser kann Web MIDI, aber das MIDI-System des Rechners meldet einen Fehler. Noch einmal versuchen lohnt. */
  broken: boolean
  /** Nur angesteckte Eingänge */
  devices: readonly MidiDevice[]
}

/** Was der Browser hergibt, ohne zu fragen: So steht der Grund schon vor dem ersten Klick da. */
export function support(): "off" | "unsupported" | "insecure" {
  if (globalThis.isSecureContext === false) return "insecure"          // dort fehlt `requestMIDIAccess` auch in Chrome
  return typeof globalThis.navigator?.requestMIDIAccess === "function" ? "off" : "unsupported"
}

export const useMidi = create<MidiAccessState>()(() => ({ state: support(), broken: false, devices: [] }))
const set = useMidi.setState

export interface DeviceHook {
  /** `stamp`: Uhr der Seite (`performance.now`) in Millisekunden */
  message(device: MidiDevice, bytes: Uint8Array, stamp: number): void
  /** Abgesteckt oder ausgeschaltet */
  gone(deviceId: string): void
}
let hook: DeviceHook | null = null
export const attachDevices = (next: DeviceHook): void => { hook = next }

const MAX_NAME = 80
const cleanName = (name: string | null): string => [...oneLine(noControls(name ?? ""))].slice(0, MAX_NAME).join("")

let access: MIDIAccess | null = null
const inputs = new Map<string, { port: MIDIInput; device: MidiDevice }>()
/** Zählt Ein- und Ausschalten: Eine späte Antwort auf eine alte Frage gilt nicht mehr. */
let turn = 0

/** Muss aus einem Klick kommen. Nach einer Ablehnung darf man noch einmal fragen, ob der Browser es zeigt, entscheidet er. */
export async function connect(): Promise<void> {
  const { state } = useMidi.getState()
  if (state === "asking" || state === "ready") return
  const possible = support()
  if (possible !== "off") return set({ state: possible, broken: false })
  const mine = ++turn
  set({ state: "asking", broken: false })
  try {
    const found = await navigator.requestMIDIAccess({ sysex: false })
    if (mine !== turn) return
    access = found
    found.onstatechange = refresh
    set({ state: "ready" })
    refresh()
  } catch (error) {
    if (mine !== turn) return
    const name = (error as Error | null)?.name
    const denied = name === "NotAllowedError" || name === "SecurityError"
    set({ state: denied ? "denied" : "unsupported", broken: !denied })
  }
}

/** Gibt alle Geräte frei, andere Programme können sie dann wieder benutzen. */
export function disconnect(): void {
  turn++
  if (access) access.onstatechange = null
  access = null
  for (const id of [...inputs.keys()]) drop(id)
  set({ state: support(), broken: false, devices: [] })
}

/** Nach jedem An- und Abstecken. Chrome behält abgesteckte Geräte in seiner Liste, Firefox nicht. */
function refresh(): void {
  if (!access) return
  const ports: MIDIInput[] = []
  access.inputs.forEach((port) => { if (port.state === "connected") ports.push(port) })
  for (const [id, { port }] of [...inputs]) if (!ports.includes(port)) drop(id)
  for (const port of ports) if (!inputs.has(port.id)) add(port)
  publish(ports.map((port) => port.id))
}

/** Meldet die Liste nur, wenn sich etwas geändert hat: Auch das Öffnen eines Geräts löst `statechange` aus. */
function publish(ids: Iterable<string> = inputs.keys()): void {
  const devices = [...ids].flatMap((id) => inputs.get(id)?.device ?? [])
  const old = useMidi.getState().devices
  if (devices.length !== old.length || devices.some((d, i) => d !== old[i])) set({ devices })
}

function add(port: MIDIInput): void {
  const { id } = port
  const entry = { port, device: { id, name: cleanName(port.name), busy: false } }
  inputs.set(id, entry)
  port.onmidimessage = (e) => { if (e.data) hook?.message(entry.device, e.data, e.timeStamp) }
  const busy = (value: boolean) => {
    if (inputs.get(id) !== entry || entry.device.busy === value) return
    entry.device = { ...entry.device, busy: value }
    publish(useMidi.getState().devices.map((d) => d.id))
  }
  port.open().then(() => busy(false), () => busy(true))
}

function drop(id: string): void {
  const entry = inputs.get(id)
  if (!entry) return
  inputs.delete(id)
  entry.port.onmidimessage = null
  entry.port.close().catch(() => undefined)          // abgesteckt ist es schon zu
  hook?.gone(id)
}
