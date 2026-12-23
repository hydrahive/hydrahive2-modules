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

export class FakeAccess {
  inputs = new Map<string, FakeInput>()
  onstatechange: Handler<unknown> = null
  constructor(...ports: FakeInput[]) { for (const p of ports) this.inputs.set(p.id, p) }
  plug(port: FakeInput) {
    port.state = "connected"
    this.inputs.set(port.id, port)
    this.onstatechange?.({ port })
  }
  /** `forget`: wie Firefox, das Gerät verschwindet auch aus der Liste. */
  unplug(port: FakeInput, forget = false) {
    port.state = "disconnected"
    if (forget) this.inputs.delete(port.id)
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
