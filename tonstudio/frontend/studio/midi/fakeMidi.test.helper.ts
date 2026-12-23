// Nachgebildetes Web MIDI: Geräte lassen sich an- und abstecken und spielen Bytes ab.
import { vi } from "vitest"

type Handler<E> = ((e: E) => void) | null

export class FakeInput {
  type = "input"
  state = "connected"
  onmidimessage: Handler<{ data: Uint8Array | null; timeStamp: number }> = null
  /** Ein anderes Programm hält das Gerät. */
  taken = false
  id: string
  name: string | null
  constructor(id: string, name: string | null = id) {
    this.id = id
    this.name = name
  }
  open = async () => { if (this.taken) throw new DOMException("belegt", "InvalidAccessError") }
  close = vi.fn(async () => undefined)
  send(bytes: number[], timeStamp = 0) { this.onmidimessage?.({ data: Uint8Array.from(bytes), timeStamp }) }
}

/** Ausgang, der mitschreibt. `clear` gibt es nur in manchen Browsern, ohne `clearable` fehlt es. */
export class FakeOutput {
  type = "output"
  state = "connected"
  taken = false
  sent: { bytes: number[]; stamp: number }[] = []
  clear?: () => void
  id: string
  name: string | null
  constructor(id: string, name: string | null = id, clearable = false) {
    this.id = id
    this.name = name
    if (clearable) this.clear = () => { this.sent = this.sent.filter((m) => m.stamp <= performance.now()) }
  }
  open = async () => { if (this.taken) throw new DOMException("belegt", "InvalidAccessError") }
  close = vi.fn(async () => undefined)
  send(bytes: number[], stamp = 0) {
    if (this.state !== "connected") throw new DOMException("weg", "InvalidStateError")
    this.sent.push({ bytes: [...bytes], stamp })
  }
}

type FakePort = FakeInput | FakeOutput
export class FakeAccess {
  inputs = new Map<string, FakeInput>()
  outputs = new Map<string, FakeOutput>()
  onstatechange: Handler<unknown> = null
  constructor(...ports: FakePort[]) { for (const p of ports) this.put(p) }
  private put(port: FakePort) {
    if (port instanceof FakeInput) this.inputs.set(port.id, port)
    else this.outputs.set(port.id, port)
  }
  plug(port: FakePort) {
    port.state = "connected"
    this.put(port)
    this.onstatechange?.({ port })
  }
  /** `forget`: wie Firefox, das Gerät verschwindet auch aus der Liste. */
  unplug(port: FakePort, forget = false) {
    port.state = "disconnected"
    if (forget) (port instanceof FakeInput ? this.inputs : this.outputs).delete(port.id)
    this.onstatechange?.({ port })
  }
}

/** Stellt `navigator.requestMIDIAccess` bereit. `answer`: Zugriff oder Fehler, `null`: Der Browser kennt Web MIDI nicht. */
export function fakeBrowser(answer: FakeAccess | Error | Promise<FakeAccess> | null, secure = true) {
  const request = vi.fn(async (_options?: unknown) => { if (answer instanceof Error) throw answer; return answer })
  vi.stubGlobal("isSecureContext", secure)
  vi.stubGlobal("navigator", answer === null ? {} : { requestMIDIAccess: request })
  return request
}
/** Lässt wartende Zusagen (Öffnen, Schließen) durch. */
export const settle = () => new Promise<void>((done) => { setTimeout(done) })
