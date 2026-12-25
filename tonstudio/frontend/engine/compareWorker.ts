// Misst eine Fassung im Worker, die Seite bleibt bedienbar. Beenden bricht ab.
import { comparisonOf, type Sides } from "./comparison"

onmessage = ({ data: { template, take, rate } }: MessageEvent<{ template: Sides; take: Sides; rate: number }>) => {
  postMessage(comparisonOf(template, take, rate))
}
