// Zustand des Studios: der offene Song und sein Speicherstand. Der Speicher lebt länger als die Seite: Wer sie mit
// ungespeicherten Änderungen verlässt, findet sie beim Zurückkommen wieder (der Kern kennt keine Sperre beim Seitenwechsel).
import { create } from "zustand"
import { useAuthStore } from "@/features/auth/useAuthStore"
import { tonstudioApi } from "../api"
import type { Song } from "../types"
import { gripKey, keepSame, MAX_STEPS, record, travel, type Step } from "./history"
import { breaksCompare, endCompare, type Mixing, NO_MIXING, savedSong, without } from "./mixer/compare"
import * as rescue from "./rescue"
import { frozenTouched } from "./trackEdits"

const SAVE_DELAY_MS = 2000
const RETRY_MS = 10_000
/** Der Umbau des Songablaufs nimmt auch eingefrorene Spuren mit, danach wird ihr Klang neu gerechnet. */
const MOVES_FROZEN = /^(section_|rescue$)/

/**
 * `error`: Speichern ging schief, die Änderungen sind noch da. `conflict`: Der Song wurde woanders geändert.
 * `gone`: Es gibt ihn nicht mehr. Bei beiden hält das Speichern an, bis der Nutzer entscheidet.
 */
export type SaveStatus = "saved" | "dirty" | "saving" | "error" | "conflict" | "gone"

interface StudioState {
  projectId: string
  song: Song | null
  status: SaveStatus
  /** Meldung zu `error`, leer bei fehlender Verbindung */
  error: string
  /** Bezeichnung der letzten Änderung */
  lastChange: string
  /** Letzte Änderung, die an einer eingefrorenen Spur gescheitert ist */
  refused: { trackId: string } | null
  /** Schritte zum Rückgängigmachen und Wiederholen, der nächste steht jeweils am Ende */
  past: Step[]
  future: Step[]
  /** Geladener Mix-Stand und laufender Vergleich. Solange einer läuft, speichert das Studio den Mix „Jetziger Mix“. */
  mixing: Mixing
  /** Nicht gespeicherte Stände dieses Songs aus einem abgebrochenen Fenster, der neueste zuerst */
  rescued: rescue.Rescued[]
  /**
   * Die einzige Tür für Änderungen am Song. `fn` liefert einen neuen Song und lässt den alten unverändert.
   * Noten, Blöcke und Klang einer eingefrorenen Spur ändert sie nicht, das steht dann in `refused`.
   * `label` benennt den Schritt (Text `step_…`). Mit demselben `merge` bleibt es im selben Handgriff ein Schritt.
   * `mixing`: So steht es danach um Mix-Stand und Vergleich. Umschalten in einem Vergleich ist höchstens ein Schritt.
   */
  change(label: string, fn: (song: Song) => Song, merge?: string, mixing?: () => Mixing): void
  /** Beendet den Vergleich: `keep` behält, was gerade klingt, `back` holt den Mix vom Beginn. */
  endCompare(how: "keep" | "back"): void
  undo(): void
  redo(): void
  /** Speichert sofort, was offen ist. `false`: Es ist noch etwas ungespeichert. */
  flush(): Promise<boolean>
  /** Öffnet einen Song. Lässt sich der bisherige nicht speichern, bleibt er offen (`false`). */
  open(projectId: string, songId: string): Promise<boolean>
  /** Wie `open`, für einen gerade angelegten Song */
  adopt(projectId: string, song: Song): Promise<boolean>
  /** Schließt den Song, wenn nichts Ungespeichertes verloren geht. */
  close(): Promise<boolean>
  /** Holt den Stand vom Server, wenn hier nichts offen ist (zum Beispiel nach dem Umbenennen in der Bibliothek). */
  refresh(): Promise<void>
  /** Verwirft die eigenen Änderungen und lädt den Stand vom Server. Einen gelöschten Song schließt es. */
  discard(): Promise<void>
  /** Legt den eigenen Stand als neuen Song an und öffnet ihn. */
  saveAsNew(title: string): Promise<void>
  /**
   * Übernimmt den ersten Stand aus `rescued` als Änderung und speichert. Gibt es auf dem Server inzwischen etwas Neueres,
   * endet das im Konflikt. `false`: Am offenen Song ist noch etwas ungespeichert.
   */
  takeRescued(): Promise<boolean>
  /** Löscht den ersten Stand aus `rescued`. */
  dropRescued(): void
}

type Failure = Error & { status?: number }
const EMPTY = { projectId: "", song: null, status: "saved", error: "", lastChange: "", mixing: NO_MIXING } as const
const NO_STEPS = { past: [], future: [] }
const currentUser = () => useAuthStore.getState().username

let timer: ReturnType<typeof setTimeout> | undefined
/** Laufendes Speichern, damit nie zwei gleichzeitig unterwegs sind */
let running: Promise<void> | null = null
/** Zählt Öffnen und Schließen: Eine späte Antwort darf keinen neueren Song ersetzen. */
let turn = 0
/** Zählt Wünsche zum Öffnen, der letzte gilt. */
let wish = 0
/** Wem der offene Song gehört. Nach einem Benutzerwechsel im selben Fenster darf er nicht weiterleben. */
let owner: string | null = null

/** Beendet, was gerade noch neben dem Song entsteht (Aufnahmen, Mitschnitt), damit es vorher hineinkommt. */
const settlers: { fn: () => void; last: boolean }[] = []
/** `last`: erst nach allen anderen. Der Mitschnitt zeigt auf Patterns, die eine Aufnahme gerade noch anlegt. */
export const attachSettle = (fn: () => void, last = false): void => { settlers.push({ fn, last }) }
const settle = () => { for (const late of [false, true]) for (const { fn, last } of settlers) if (last === late) fn() }
/** Sichert alles, bevor ein anderer Song an die Stelle des offenen tritt. */
async function leave(): Promise<boolean> {
  for (;;) {
    settle()
    if (!(await useStudio.getState().flush())) return false
    // Während des Speicherns kann eine neue Aufnahme begonnen haben
    settle()
    if (!hasUnsaved()) return true
  }
}

export const hasUnsaved = (): boolean => useStudio.getState().status !== "saved"

/** Nach dem Anmelden als jemand anderes: nichts vom Vorgänger zeigen oder unter dessen Nachfolger speichern. */
export function dropForeignSong(): void {
  if (useStudio.getState().song && owner !== currentUser()) show("", null)
}

function schedule(ms: number): void {
  clearTimeout(timer)
  timer = setTimeout(() => void useStudio.getState().flush(), ms)
}

function show(projectId: string, song: Song | null, rescued: rescue.Rescued[] = []): void {
  clearTimeout(timer)
  turn++
  owner = currentUser()
  rescue.begin(owner, projectId, song)
  useStudio.setState({ ...EMPTY, ...NO_STEPS, projectId, song, rescued })
}

/** Übernimmt einen geänderten Song und merkt ihn zum Speichern vor. */
function put(next: Partial<StudioState> & { song: Song }): void {
  const { status } = useStudio.getState()
  const halted = status === "conflict" || status === "gone"
  useStudio.setState({ ...next, ...(halted || status === "saving" ? {} : { status: "dirty", error: "" }) })
  if (!halted) schedule(SAVE_DELAY_MS)
  rescue.keep(savedSong(next.song, useStudio.getState().mixing.compare))
}

async function save(): Promise<void> {
  const { projectId, song, mixing } = useStudio.getState()
  if (!song) return
  const sent = savedSong(song, mixing.compare)
  useStudio.setState({ status: "saving", error: "" })
  const mine = turn
  try {
    const saved = await tonstudioApi.saveSong(projectId, sent)
    if (mine !== turn) return
    const now = useStudio.getState().song
    if (now === song || !now) {
      useStudio.setState({ song: sent === song ? keepSame(sent, saved) : { ...song, version: saved.version, updated_at: saved.updated_at }, status: "saved" })
      rescue.drop()
    } else {
      // Während des Speicherns ging die Arbeit weiter: nur die Version übernehmen
      const next = { ...now, version: saved.version, updated_at: saved.updated_at }
      useStudio.setState({ song: next, status: "dirty" })
      rescue.keep(savedSong(next, useStudio.getState().mixing.compare))
    }
  } catch (e) {
    if (mine !== turn) return
    const { status, message } = e as Failure
    if (status === 409) useStudio.setState({ status: "conflict" })
    else if (status === 404) useStudio.setState({ status: "gone" })
    else {
      // fetch wirft bei fehlender Verbindung einen TypeError mit englischem Text
      useStudio.setState({ status: "error", error: e instanceof TypeError ? "" : message })
      // Verbindung weg oder Server gestört: von selbst wieder versuchen. Abgelehntes bliebe abgelehnt.
      if (!status || status >= 500) schedule(RETRY_MS)
    }
  }
}

export const useStudio = create<StudioState>()((set, get) => ({
  ...EMPTY,
  ...NO_STEPS,
  rescued: [],
  refused: null,

  change(label, fn, merge, after) {
    const { song, past, mixing } = get()
    if (!song) return
    const next = fn(song)
    const then = after?.()
    if (next === song) return void (then && set({ mixing: then }))
    const trackId = MOVES_FROZEN.test(label) ? undefined : frozenTouched(song, next)
    if (trackId !== undefined) return set({ refused: { trackId } })
    // Der Vergleich hält Mischungen fest, zu denen der Song danach nicht mehr passt. Er endet vorher, was klingt, bleibt.
    const old = !then && mixing.compare && breaksCompare(label, song, next) ? endCompare(song, past, mixing, "keep") : { past, mixing }
    const step = { label, song, mixing: old.mixing, merge: merge && gripKey(merge) }
    put({ song: next, lastChange: label, past: record(old.past, step, then?.compare?.id), future: [], mixing: then ?? old.mixing })
  },

  endCompare(how) {
    const { song, past, future, mixing } = get()
    if (!song || !mixing.compare) return
    const ended = endCompare(song, past, mixing, how)
    const idle = ended.song === song && ended.past.length === past.length
    // Immer ein neues Objekt: Ein laufendes Speichern hält den Song sonst für gespeichert, es schickt aber den jetzigen Mix.
    put({ ...ended, song: { ...ended.song }, past: ended.past.slice(-MAX_STEPS), future: idle ? without(future, mixing.compare) : [] })
  },

  undo() {
    const { song, mixing, past, future } = get()
    const step = song && travel(song, mixing, past, future)
    if (step) put({ song: step.song, mixing: step.mixing, past: step.from, future: step.to })
  },

  redo() {
    const { song, mixing, past, future } = get()
    const step = song && travel(song, mixing, future, past)
    if (step) put({ song: step.song, mixing: step.mixing, past: step.to, future: step.from })
  },

  async flush() {
    clearTimeout(timer)
    for (;;) {
      // Abgemeldet: Die Änderungen warten, bis derselbe Nutzer wieder da ist
      if (hasUnsaved() && owner !== currentUser()) return false
      if (running) await running
      else if (get().status === "dirty" || get().status === "error") {
        running = save().finally(() => { running = null })
        await running
        // Fehler: nicht im Kreis versuchen
        if (get().status === "error") return false
      } else return !hasUnsaved()
    }
  },

  async open(projectId, songId) {
    const mine = ++wish
    const user = currentUser()
    if (!(await leave())) return false
    const song = await tonstudioApi.getSong(projectId, songId)
    const rescued = await rescue.find(user, projectId, song)
    // Inzwischen etwas anderes geöffnet, am alten Song weitergearbeitet oder jemand anderes angemeldet
    if (mine !== wish || !(await leave()) || user !== currentUser()) return false
    show(projectId, song, rescued)
    return true
  },

  async adopt(projectId, song) {
    const mine = ++wish
    if (!(await leave()) || mine !== wish) return false
    show(projectId, song)
    return true
  },

  async close() {
    wish++
    if (!(await leave())) return false
    show("", null)
    return true
  },

  async refresh() {
    const { projectId, song, mixing } = get()
    if (!song || hasUnsaved() || mixing.compare) return
    const mine = turn
    try {
      const fresh = await tonstudioApi.getSong(projectId, song.id)
      if (mine === turn && get().song === song && fresh.version !== song.version) set({ song: fresh, ...NO_STEPS })
    } catch (e) {
      if ((e as Failure).status === 404 && mine === turn && get().song === song) show("", null)
      throw e
    }
  },

  async discard() {
    const { projectId, song, status } = get()
    if (!song) return
    const fresh = status === "gone" ? null : await tonstudioApi.getSong(projectId, song.id)
    rescue.drop()
    show(fresh ? projectId : "", fresh, fresh ? get().rescued : [])
  },

  async saveAsNew(title) {
    settle()
    const { projectId, song } = get()
    if (!song) return
    const copy = await tonstudioApi.importSong(projectId, { ...song, title })
    rescue.drop()
    show(projectId, copy)
  },

  async takeRescued() {
    const [found] = get().rescued
    if (!found) return true
    // Erst den offenen Song sichern: Der Stand ersetzt ihn ganz
    if (!(await leave()) || get().rescued[0] !== found) return false
    set({ rescued: get().rescued.slice(1) })
    rescue.replace(found.key)
    // Mit der Version, auf der er beruht: Hat sich der Song seitdem geändert, lehnt der Server ab (409).
    get().change("rescue", () => found.song)
    await get().flush()
    return true
  },

  dropRescued() {
    const [found, ...rest] = get().rescued
    if (!found) return
    rescue.forget(found.key)
    set({ rescued: rest })
  },
}))

// Tab schließen oder neu laden: Der Browser fragt nach, solange etwas ungespeichert ist. Handys schließen Tabs im
// Hintergrund ohne Nachfrage, deshalb wird beim Verstecken gleich gespeichert.
if (typeof window !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return
    rescue.writeNow()
    void useStudio.getState().flush()
  })
  window.addEventListener("pagehide", () => {
    settle()
    rescue.writeNow()
  })
  window.addEventListener("beforeunload", (e) => {
    settle()
    if (!hasUnsaved()) return
    rescue.writeNow()
    void useStudio.getState().flush()
    e.preventDefault()
  })
}
