// Prüft einen Song, der nicht vom Server kommt, sondern aus dem Browser: Er kann alt oder kaputt sein, und die Oberfläche
// verlässt sich auf seine Form. Bereiche wie in backend/song_model.py und song_model_midi.py, das letzte Wort hat der
// Server beim Speichern. Bekommt das Format neue Pflichtfelder, gehören sie auch hierher.
import { isCurves, isMasterCurves } from "../edit/automationModel"
import { isLimiter, isSidechain } from "../edit/dynamicsModel"
import { isEffects, isReturns, isShares } from "../edit/effectModel"
import { MAX_TICK, SLOTS } from "../edit/limits"
import type { Song } from "../types"

type Bag = Record<string, unknown>
const bag = (v: unknown): v is Bag => typeof v === "object" && v !== null && !Array.isArray(v)
/** Weit über allen Grenzen des Servers (höchstens 500): Hier geht es nur darum, dass nichts die Seite lahmlegt. */
const MAX_TEXT = 4_000
const longText = (v: unknown): v is string => typeof v === "string"
const text = (v: unknown): v is string => longText(v) && v.length <= MAX_TEXT
const textOrNull = (v: unknown) => v === null || text(v)
const flag = (v: unknown) => typeof v === "boolean"
const num = (v: unknown, min: number, max: number) => typeof v === "number" && v >= min && v <= max
const int = (v: unknown, min: number, max: number) => Number.isInteger(v) && num(v, min, max)
const tick = (v: unknown) => int(v, 0, MAX_TICK)
const length = (v: unknown) => int(v, 1, MAX_TICK)
const midi = (v: unknown) => int(v, 0, 127)
const list = (v: unknown, each: (x: unknown) => boolean): v is unknown[] => Array.isArray(v) && v.every(each)
const bags = (v: unknown, each: (x: Bag) => boolean) => list(v, (x) => bag(x) && each(x))

const extra = (v: unknown) => bag(v) && (v.p === undefined || num(v.p, 0, 1)) && (v.r === undefined || int(v.r, 1, 8))
  && (v.s === undefined || int(v.s, -MAX_TICK, MAX_TICK))
const note = (v: unknown) => Array.isArray(v) && (v.length === 4 || (v.length === 5 && extra(v[4])))
  && tick(v[0]) && length(v[1]) && midi(v[2]) && int(v[3], 1, 127)

function event(v: unknown): boolean {
  if (!Array.isArray(v) || !tick(v[0])) return false
  if (v[1] === "cc") return v.length === 4 && midi(v[2]) && midi(v[3])
  if (v[1] === "bend") return v.length === 3 && int(v[2], 0, 16383)
  return (v[1] === "program" || v[1] === "pressure") && v.length === 3 && midi(v[2])
}

/** Zeilen des Beatcomputers: Tonhöhe als Text ohne führende Null, dadurch höchstens 128 */
const ROW_NAME = /^(0|[1-9][0-9]?|1[01][0-9]|12[0-7])$/
const row = (v: unknown) => bag(v) && (v.mute === undefined || flag(v.mute)) && (v.solo === undefined || flag(v.solo))
  && (v.swing === undefined || num(v.swing, 0, 1))
const rows = (v: unknown) => v === undefined || (bag(v) && Object.entries(v).every(([name, x]) => ROW_NAME.test(name) && row(x)))

const pattern = (v: unknown) => bag(v) && text(v.name) && (v.kind === "notes" || v.kind === "drums") && length(v.length)
  && bag(v.grid) && int(v.grid.steps, 1, 256) && num(v.grid.swing, 0, 1) && rows(v.grid.rows)
  && list(v.notes, note) && list(v.events, event)

/** Quelle im Projekt, nie darüber. Andere lehnte der Server beim Speichern ab, der Stand ließe sich dann nicht retten. */
const source = (v: unknown) => text(v) && v !== "" && !v.startsWith("/") && !v.includes("\0") && !v.split("/").includes("..")
const clip = (c: Bag) => text(c.id) && source(c.source_rel) && num(c.gain_db, -60, 24)
  && [c.t_start, c.src_start, c.src_end, c.fade_in, c.fade_out].every((n) => num(n, 0, Number.MAX_VALUE))

const part = (p: Bag, patterns: Bag) => text(p.id) && text(p.pattern_id) && Object.hasOwn(patterns, p.pattern_id)
  && tick(p.tick_start) && length(p.length) && tick(p.offset) && flag(p.mute)

/** Pattern-Plätze: nur A bis H, jeder zeigt auf ein Pattern im Song */
const slots = (v: unknown, patterns: Bag) => v === undefined || (bag(v) && Object.entries(v).every(([name, id]) => (
  (SLOTS as readonly string[]).includes(name) && text(id) && Object.hasOwn(patterns, id))))

const MAX_SAMPLE_TIME = 86_400
/** Eigene Samples je Tonhöhe. Verweise im Projekt nach draußen kennt nur der Server. */
const pad = (v: unknown) => bag(v) && source(v.source_rel) && num(v.start_s, 0, MAX_SAMPLE_TIME)
  && (v.end_s === null || (num(v.end_s, 0, MAX_SAMPLE_TIME) && (v.end_s as number) > (v.start_s as number)))
  && num(v.tune, -24, 24) && num(v.gain_db, -60, 24) && num(v.pan, -1, 1) && int(v.choke, 0, 8)
const pads = (v: unknown) => v === undefined || (bag(v) && Object.entries(v).every(([name, x]) => ROW_NAME.test(name) && pad(x)))

/** Audio-Loops auf den Plätzen einer Audiospur */
const loop = (v: unknown) => bag(v) && source(v.source_rel) && num(v.start_s, 0, MAX_SAMPLE_TIME) && int(v.bars, 1, 256) && num(v.gain_db, -60, 24)
  && (v.end_s === null || (num(v.end_s, 0, MAX_SAMPLE_TIME) && (v.end_s as number) > (v.start_s as number)))
const loops = (v: unknown) => v === undefined || (bag(v) && Object.entries(v).every(([name, x]) => (SLOTS as readonly string[]).includes(name) && loop(x)))

const instrument = (v: unknown) => bag(v) && text(v.soundfont) && int(v.bank, 0, 16383) && midi(v.program)
  && flag(v.drums) && text(v.drum_map)

function track(t: Bag, patterns: Bag): boolean {
  if (!text(t.id) || !text(t.name) || !text(t.role) || !textOrNull(t.color) || !num(t.gain_db, -60, 24) || !num(t.pan, -1, 1)
    || !flag(t.mute) || !flag(t.solo) || !list(t.inserts, bag) || !bag(t.sends) || !isCurves(t.automation)
    || (t.group !== undefined && !text(t.group)) || !isEffects(t.effects) || !isShares(t.sends) || !isSidechain(t.sidechain)) return false
  if (t.kind === "audio") return bags(t.clips, clip) && loops(t.slots)
  return t.kind === "midi" && instrument(t.instrument) && int(t.transpose, -127, 127) && int(t.velocity_offset, -127, 127)
    && num(t.delay_ms, -1000, 1000) && (t.frozen === undefined || t.frozen === true) && bags(t.parts, (p) => part(p, patterns))
    && slots(t.slots, patterns) && pads(t.pads)
}

/** Eine Karte (Tempo, Takt) beginnt bei Tick 0 und steigt an. */
const map = (v: unknown, each: (x: Bag) => boolean) => bags(v, (x) => tick(x.tick) && each(x))
  && (v as { tick: number }[])[0]?.tick === 0
  && (v as { tick: number }[]).every((x, i, all) => i === 0 || x.tick > all[i - 1].tick)

const group = (g: Bag) => text(g.id) && text(g.name) && textOrNull(g.color) && flag(g.mute) && flag(g.solo)
  && (g.gain_db === undefined || num(g.gain_db, -60, 24)) && (g.pan === undefined || num(g.pan, -1, 1))
  && isEffects(g.effects) && (g.sends === undefined || isShares(g.sends)) && isSidechain(g.sidechain) && (g.automation === undefined || isCurves(g.automation))

/** Jede Gruppe einer Spur gibt es genau einmal, und ihre Spuren stehen beieinander. */
function grouped(tracks: Bag[], groups: unknown): boolean {
  if (groups !== undefined && !bags(groups, group)) return false
  const ids = ((groups ?? []) as Bag[]).map((g) => g.id)
  const runs = tracks.map((t) => t.group).filter((id, i, all) => id !== undefined && id !== all[i - 1])
  return new Set(ids).size === ids.length && new Set(runs).size === runs.length && runs.every((id) => ids.includes(id))
}

const section = (s: Bag) => text(s.id) && text(s.name) && text(s.kind) && tick(s.tick_start) && tick(s.tick_end) && textOrNull(s.lyrics_section)

export function isSong(v: unknown): v is Song {
  if (!bag(v) || v.format !== "hydrahive.song" || v.format_version !== 2 || v.ppq !== 480) return false
  const { patterns, master, lyrics, score } = v
  return text(v.id) && int(v.version, 1, Number.MAX_SAFE_INTEGER) && text(v.title) && v.title !== ""
    && text(v.created_at) && text(v.updated_at) && num(v.bpm, 0, 400) && text(v.time_signature) && textOrNull(v.key)
    && map(v.tempo_map, (x) => num(x.bpm, Number.MIN_VALUE, 400) && (x.ramp === undefined || x.ramp === true))
    && map(v.signature_map, (x) => int(x.num, 1, 99) && [1, 2, 4, 8, 16, 32, 64].includes(x.den as number))
    && bags(v.chords, (x) => tick(x.tick) && text(x.name))
    && bags(v.sections, section)
    && bag(patterns) && Object.values(patterns).every(pattern)
    && bags(v.tracks, (t) => track(t, patterns)) && grouped(v.tracks as Bag[], v.groups)
    && bag(master) && num(master.gain_db, -60, 24) && num(master.loudness_lufs, -40, 0) && isLimiter(master.limiter) && (master.automation === undefined || isMasterCurves(master.automation)) && isReturns(v.returns)
    && bag(lyrics) && bag(score) && [score.copyright, score.file_name].every((x) => x === undefined || longText(x))
}
