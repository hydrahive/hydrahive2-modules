// Zustand des Studios: der offene Song und sein Speicherstand. Der Speicher lebt länger als die Seite: Wer sie mit
// ungespeicherten Änderungen verlässt, findet sie beim Zurückkommen wieder (der Kern kennt keine Sperre beim Seitenwechsel).
import { create } from "zustand"
import { useAuthStore } from "@/features/auth/useAuthStore"
import { tonstudioApi } from "../api"
import type { Song } from "../types"
import { gripKey, keepSame, record, travel, type Step } from "./history"

const SAVE_DELAY_MS = 2000
const RETRY_MS = 10_000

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
  /** Schritte zum Rückgängigmachen und Wiederholen, der nächste steht jeweils am Ende */
  past: Step[]
  future: Step[]
  /**
   * Die einzige Tür für Änderungen am Song. `fn` liefert einen neuen Song und lässt den alten unverändert.
   * `label` benennt den Schritt (Text `step_…`). Mit demselben `merge` bleibt es im selben Handgriff ein Schritt.
   */
  change(label: string, fn: (song: Song) => Song, merge?: string): void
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
}

type Failure = Error & { status?: number }
const EMPTY = { projectId: "", song: null, status: "saved", error: "", lastChange: "" } as const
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

export const hasUnsaved = (): boolean => useStudio.getState().status !== "saved"

/** Nach dem Anmelden als jemand anderes: nichts vom Vorgänger zeigen oder unter dessen Nachfolger speichern. */
export function dropForeignSong(): void {
  if (useStudio.getState().song && owner !== currentUser()) show("", null)
}

function schedule(ms: number): void {
  clearTimeout(timer)
  timer = setTimeout(() => void useStudio.getState().flush(), ms)
}

function show(projectId: string, song: Song | null): void {
  clearTimeout(timer)
  turn++
  owner = currentUser()
  useStudio.setState({ ...EMPTY, ...NO_STEPS, projectId, song })
}

/** Übernimmt einen geänderten Song und merkt ihn zum Speichern vor. */
function put(next: Partial<StudioState>): void {
  const { status } = useStudio.getState()
  const halted = status === "conflict" || status === "gone"
  useStudio.setState({ ...next, ...(halted || status === "saving" ? {} : { status: "dirty", error: "" }) })
  if (!halted) schedule(SAVE_DELAY_MS)
}

async function save(): Promise<void> {
  const { projectId, song: sent } = useStudio.getState()
  if (!sent) return
  useStudio.setState({ status: "saving", error: "" })
  const mine = turn
  try {
    const saved = await tonstudioApi.saveSong(projectId, sent)
    if (mine !== turn) return
    const now = useStudio.getState().song
    if (now === sent || !now) useStudio.setState({ song: keepSame(sent, saved), status: "saved" })
    // Während des Speicherns ging die Arbeit weiter: nur die Version übernehmen
    else useStudio.setState({ song: { ...now, version: saved.version, updated_at: saved.updated_at }, status: "dirty" })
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

  change(label, fn, merge) {
    const { song, past } = get()
    if (!song) return
    const next = fn(song)
    if (next === song) return
    put({ song: next, lastChange: label, past: record(past, { label, song, merge: merge && gripKey(merge) }), future: [] })
  },

  undo() {
    const { song, past, future } = get()
    const step = song && travel(song, past, future)
    if (step) put({ song: step.song, past: step.from, future: step.to })
  },

  redo() {
    const { song, past, future } = get()
    const step = song && travel(song, future, past)
    if (step) put({ song: step.song, past: step.to, future: step.from })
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
    if (!(await get().flush())) return false
    const song = await tonstudioApi.getSong(projectId, songId)
    // Inzwischen etwas anderes geöffnet oder am alten Song weitergearbeitet
    if (mine !== wish || !(await get().flush())) return false
    show(projectId, song)
    return true
  },

  async adopt(projectId, song) {
    const mine = ++wish
    if (!(await get().flush()) || mine !== wish) return false
    show(projectId, song)
    return true
  },

  async close() {
    wish++
    if (!(await get().flush())) return false
    show("", null)
    return true
  },

  async refresh() {
    const { projectId, song } = get()
    if (!song || hasUnsaved()) return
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
    if (status === "gone") return show("", null)
    show(projectId, await tonstudioApi.getSong(projectId, song.id))
  },

  async saveAsNew(title) {
    const { projectId, song } = get()
    if (!song) return
    show(projectId, await tonstudioApi.importSong(projectId, { ...song, title }))
  },
}))

// Tab schließen oder neu laden: Der Browser fragt nach, solange etwas ungespeichert ist. Handys schließen Tabs im
// Hintergrund ohne Nachfrage, deshalb wird beim Verstecken gleich gespeichert.
if (typeof window !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void useStudio.getState().flush()
  })
  window.addEventListener("beforeunload", (e) => {
    if (!hasUnsaved()) return
    void useStudio.getState().flush()
    e.preventDefault()
  })
}
