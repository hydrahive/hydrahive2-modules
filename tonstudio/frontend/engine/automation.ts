// Automations-Kurven in der Wiedergabe. Sie folgen derselben Zeitachse wie der Ablaufplaner und planen wie er nur ein kurzes
// Stück voraus. Solange der Song läuft, gehören ihnen die Regler, danach gilt wieder deren Einstellung.
import type { AutomationOwner } from "../edit/automation"
import type { Song } from "../types"
import { curvedControls, CurveLane, type Locate } from "./curveLane"
import { RAMP_S, type Dial } from "./gain"
import { tailSeconds } from "./returns"
import type { Strip } from "./strip"
import { secondIn, type Timeline } from "./timeline"

/** So lange bleibt am Songende der letzte Wert stehen: Nach einem Ausblenden soll der Ausklang nicht wieder laut werden. */
const REST_S = 3
/** So langsam geht es danach zurück */
const RETURN_S = 0.2

const locator = (line: Timeline): Locate => (time) => {
  const span = line.spanAt(time)
  return { tick: span.clock.toTicks(secondIn(span, time)), timeOf: (tick) => span.at + span.clock.toSeconds(tick) - span.second, until: span.until }
}

export class Automation {
  private readonly ctx: BaseAudioContext
  private readonly stripOf: (owner: AutomationOwner) => Strip | null
  private readonly lanes = new Map<Dial, CurveLane>()
  private song: Song | null = null
  private running = false

  constructor(ctx: BaseAudioContext, stripOf: (owner: AutomationOwner) => Strip | null) {
    this.ctx = ctx
    this.stripOf = stripOf
  }

  /** Auch im Lauf, nachdem die Regler gestellt sind. Noch einmal aufrufen, wenn Kanalzüge dazugekommen sind. */
  set(song: Song, line: Timeline | null): void {
    this.song = song
    const seen = new Set<Dial>()
    for (const curved of curvedControls(song, this.stripOf)) {
      const { dial } = curved.control
      seen.add(dial)
      const lane = this.lanes.get(dial)
      if (!lane) this.lanes.set(dial, new CurveLane(curved))
      const changed = lane?.read(curved) ?? true
      if (changed && line && this.running) this.take(this.lanes.get(dial)!, line, dial.fresh ? 0 : RAMP_S)
    }
    for (const dial of this.lanes.keys()) {
      if (seen.has(dial)) continue
      dial.release(RAMP_S)
      this.lanes.delete(dial)
    }
  }

  /** Neuer Start oder Sprung: Bis der Song erklingt, stehen die Regler schon richtig. */
  begin(line: Timeline): void {
    this.running = true
    for (const lane of this.lanes.values()) this.take(lane, line)
  }

  plan(line: Timeline, limit: number): void {
    if (!this.running || limit === Infinity) return
    const locate = locator(line)
    for (const lane of this.lanes.values()) {
      if (lane.done < this.ctx.currentTime) this.take(lane, line)          // die Seite stand still
      lane.advance(limit, locate)
    }
  }

  stop(): void {
    if (!this.running) return
    this.running = false
    for (const dial of this.lanes.keys()) dial.release(RAMP_S)
  }

  /** Songende: Erst wenn alles verklungen ist, gehen die Regler zurück. */
  ended(): void {
    if (!this.running) return
    this.running = false
    const rest = Math.max(REST_S, this.song ? tailSeconds(this.song) : 0)
    for (const [dial, { done, value }] of this.lanes) dial.releaseAt(value, Math.max(done, this.ctx.currentTime) + rest, RETURN_S)
  }

  dispose(): void {
    this.stop()
    this.lanes.clear()
  }

  private take(lane: CurveLane, line: Timeline, ramp = RAMP_S): void {
    lane.take(locator(line), this.ctx.currentTime, line.start, ramp)
  }
}
