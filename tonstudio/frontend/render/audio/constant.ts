// Quelle mit festem oder geplantem Wert
import { AudioParam } from "./param"
import type { RenderClock } from "./ports"
import { ScheduledSourceNode } from "./scheduled"
import { BLOCK } from "./timeline"

/** Fester oder geplanter Wert als Klang */
export class ConstantSourceNode extends ScheduledSourceNode {
  readonly offset: AudioParam

  constructor(context: RenderClock, { offset = 1 }: { offset?: number } = {}) {
    super(context)
    this.offset = new AudioParam(context, 1, offset)
  }

  protected process(): void {
    const values = this.offset.read(), span = this.span(), { bus } = this.outputs[0]
    if (!span) return bus.quiet(1)
    const [out] = bus.open(1), { first, end } = span
    for (let i = 0; i < BLOCK; i++) out[i] = i < first || i >= end ? 0 : values ? values[i] : this.offset.level
  }
}
