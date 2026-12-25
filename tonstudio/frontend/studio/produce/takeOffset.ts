import { measureOffset, type Offset } from "../../core/align"

type Measure = (a: Float32Array, b: Float32Array) => Pick<Offset, "seconds" | "sure">

/**
 * So viel später als in der Vorlage klingt es in der Fassung. Eine nachbearbeitete (`source`: woraus sie entstand) gleicht ihrer
 * Ausgangsfassung mehr als der Skizze, bei einem einzelnen Instrument erst recht. Ist nichts messbar, gilt deren Versatz.
 */
export function lateOf(template: Float32Array, take: Float32Array, source: Float32Array | null, rate: number, measure: Measure = (a, b) => measureOffset(a, b, rate)): number {
  if (!source) return measure(template, take).seconds
  const [before, step] = [measure(template, source), measure(source, take)]
  if (before.sure && step.sure) return before.seconds + step.seconds
  const direct = measure(template, take)
  return direct.sure ? direct.seconds : before.seconds + step.seconds
}
