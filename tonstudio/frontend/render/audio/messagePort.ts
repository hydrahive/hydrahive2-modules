// Nachrichten zwischen einem Worklet-Knoten und seinem Prozessor. Beide laufen hier im selben Thread, der Inhalt wird trotzdem
// kopiert: Sonst sähe eine Seite, was die andere später ändert. Zugestellt wird, sobald das Rechnen eine Pause macht.

export interface PortEvent {
  readonly type: "message"
  readonly data: unknown
}
type Listener = (event: PortEvent) => unknown

export interface PortHooks {
  /** Läuft vor jeder Zustellung */
  before?: () => void
  /** Ein Empfänger hat geworfen */
  failed: (error: unknown) => void
}

export class Port {
  private other: Port | null = null
  private readonly queue: PortEvent[] = []
  private readonly listeners = new Set<Listener>()
  private readonly hooks: PortHooks
  private handler: Listener | null = null
  private started = false
  private scheduled = false

  private constructor(hooks: PortHooks) {
    this.hooks = hooks
  }

  /** Zwei verbundene Enden. Die Angaben gelten für das, was dort ankommt. */
  static pair(first: PortHooks, second: PortHooks): [Port, Port] {
    const a = new Port(first), b = new Port(second)
    a.other = b
    b.other = a
    return [a, b]
  }

  /** Was in `transfer` steht, wandert ohne Kopie hinüber und ist hier danach leer. */
  postMessage(data: unknown, transfer: Transferable[] | { transfer?: Transferable[] } = []): void {
    const list = Array.isArray(transfer) ? transfer : transfer.transfer ?? []
    const copy: unknown = structuredClone(data, { transfer: list })
    if (!this.other) return
    this.other.queue.push({ type: "message", data: copy })
    this.other.schedule()
  }

  get onmessage(): Listener | null {
    return this.handler
  }

  /** Beginnt wie im Browser mit dem Zustellen, `addEventListener` braucht dafür `start`. */
  set onmessage(handler: Listener | null) {
    this.handler = handler
    this.start()
  }

  addEventListener(type: string, listener: Listener): void {
    if (type === "message") this.listeners.add(listener)
  }

  removeEventListener(type: string, listener: Listener): void {
    if (type === "message") this.listeners.delete(listener)
  }

  start(): void {
    this.started = true
    this.schedule()
  }

  /** Trennt beide Enden. Was noch unterwegs ist, kommt nicht mehr an. */
  close(): void {
    for (const end of [this.other, this]) {
      if (!end) continue
      end.queue.length = 0
      end.other = null
    }
  }

  private schedule(): void {
    if (this.scheduled || !this.started || this.queue.length === 0) return
    this.scheduled = true
    queueMicrotask(() => this.deliver())
  }

  private deliver(): void {
    this.scheduled = false
    for (let event = this.queue.shift(); event; event = this.queue.shift()) {
      for (const listener of [this.handler, ...this.listeners]) {
        if (!listener) continue
        try {
          this.hooks.before?.()
          const result = listener(event)
          if (result instanceof Promise) result.catch(this.hooks.failed)
        } catch (e) {
          this.hooks.failed(e)
        }
      }
    }
  }
}
