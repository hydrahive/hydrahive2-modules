// Notfall-Stand: Solange am Song etwas ungespeichert ist, liegt er zusätzlich im Browser. Er übersteht Absturz, Neuladen
// und fehlende Verbindung. Jede Sitzung (ein geöffneter Song in einem Fenster) hat ihren eigenen Stand, sonst
// überschrieben sich zwei Fenster mit demselben Song. Klappt etwas nicht, läuft das Studio ohne Notfall-Stand weiter.
import { withoutForeign } from "../edit/automationModel"
import type { Song } from "../types"
import { withinLimits, withinLooseLimit } from "../edit/limits"
import { keepSame } from "./history"
import { readRows, removeOlder, removeRows, writeRow, type RescueKey, type RescueRow } from "./rescueDb"
import { isSong } from "./songCheck"

/** So lange bleibt ein Stand liegen, den niemand abholt. */
export const KEEP_DAYS = 30
/** Beim Ziehen ändert sich der Song in jedem Bild: mit Abstand schreiben, und nie mehr als etwa 5 % der Zeit. */
const GAP_MS = 300
const GAP_PER_COST = 20
/** Antwortet die Ablage nicht, öffnet sich der Song trotzdem. */
const FIND_TIMEOUT_MS = 2000
const LOCK = "tonstudio-window-"

export interface Rescued {
  key: RescueKey
  at: number
  song: Song
}

const page = Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) => n.toString(36)).join("")
let sessions = 0
/** Platz der laufenden Sitzung, `null` ohne Song oder Nutzer */
let current: RescueKey | null = null
/** Liegt (vielleicht) etwas in der Ablage, das nach dem Speichern weg muss? */
let stored = false
/** Übernommene Stände: Der eigene ersetzt sie. */
let replaced: RescueKey[] = []
let pending: { song: Song; at: number } | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let nextWrite = 0
let started = false

const ignore = () => undefined

/** Beim ersten Gebrauch: Fenster als offen melden und alte Stände entfernen. */
function start(): void {
  if (started) return
  started = true
  // Die Sperre verschwindet mit dem Fenster, auch bei einem Absturz. Ohne HTTPS gibt es sie nicht.
  void navigator.locks?.request(LOCK + page, () => new Promise(ignore)).catch(ignore)
  removeOlder(Date.now() - KEEP_DAYS * 86_400_000).catch(ignore)
}

/** Neue Sitzung. Was von der alten noch nicht geschrieben ist, kommt vorher in die Ablage. */
export function begin(user: string | null, project: string, song: Song | null): void {
  writeNow()
  stored = false
  replaced = []
  current = user && song ? [user, project, song.id, `${page}.${++sessions}`] : null
}

/** Merkt den ungespeicherten Song vor. Geschrieben wird gleich danach, bei vielen Änderungen mit Abstand. */
export function keep(song: Song): void {
  if (!current) return
  pending = { song, at: Date.now() }
  timer ??= setTimeout(writeNow, Math.max(0, nextWrite - performance.now()))
}

export function writeNow(): void {
  clearTimeout(timer)
  timer = undefined
  if (!pending || !current) return
  const { song, at } = pending
  pending = null
  stored = true
  start()
  const begun = performance.now()
  writeRow({ key: current, at, body: JSON.stringify(song) }, replaced).catch(ignore)
  const now = performance.now()
  nextWrite = now + Math.max(GAP_MS, (now - begun) * GAP_PER_COST)
}

/** Alles gespeichert oder bewusst verworfen: Der Stand dieser Sitzung verschwindet. */
export function drop(): void {
  clearTimeout(timer)
  timer = undefined
  pending = null
  if (current && (stored || replaced.length)) removeRows([current, ...replaced]).catch(ignore)
  stored = false
  replaced = []
}

/** Der Stand geht in dieser Sitzung auf: Er verschwindet, sobald ihr eigener liegt oder alles gespeichert ist. */
export const replace = (key: RescueKey): void => { replaced.push(key) }

export const forget = (key: RescueKey): void => { removeRows([key]).catch(ignore) }

/** Fenster, die gerade offen sind. Ihre Stände sind keine Notfälle. */
async function openPages(): Promise<Set<string>> {
  const { held = [] } = (await navigator.locks?.query()) ?? {}
  return new Set(held.flatMap(({ name }) => (name?.startsWith(LOCK) ? [name.slice(LOCK.length)] : [])))
}

/** Prüft einen Stand. `null`: kaputt, oder der Server hat das alles schon. */
function read(row: RescueRow, server: Song): Rescued | null {
  try {
    const song: unknown = withoutForeign(JSON.parse(row.body))
    if (!Number.isFinite(row.at) || !isSong(song) || song.id !== server.id) return null
    withinLimits(withinLooseLimit(song))          // wirft, was der Server ohnehin ablehnt
    const { version, created_at, updated_at } = server
    return keepSame(server, { ...song, version, created_at, updated_at }) === server ? null : { key: row.key, at: row.at, song }
  } catch {
    return null
  }
}

async function search(user: string, project: string, server: Song): Promise<Rescued[]> {
  start()
  const rows = await readRows(user, project, server.id)
  if (!rows.length) return []
  const open = await openPages()
  const found: Rescued[] = []
  for (const row of rows) {
    const session = row.key[3]
    const owner = session.split(".")[0]
    // Von diesem Fenster selbst bleibt etwas liegen, wenn sich zwischendurch jemand anderes angemeldet hat
    if (session === current?.[3] || (owner !== page && open.has(owner))) continue
    const rescued = read(row, server)
    if (rescued) found.push(rescued)
    else forget(row.key)
  }
  return found.sort((a, b) => b.at - a.at)
}

/** Verwaiste Stände dieses Nutzers zu einem Song, der neueste zuerst. */
export function find(user: string | null, project: string, server: Song): Promise<Rescued[]> {
  if (!user) return Promise.resolve([])
  let late: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    search(user, project, server).catch((): Rescued[] => []),
    new Promise<Rescued[]>((resolve) => { late = setTimeout(resolve, FIND_TIMEOUT_MS, []) }),
  ]).finally(() => clearTimeout(late))
}
