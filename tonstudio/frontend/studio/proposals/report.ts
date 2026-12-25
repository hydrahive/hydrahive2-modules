// Meldet dem Server, was aus einem Vorschlag wurde. Der Song geht vor: Übernommen meldet der Browser erst, wenn die Noten im
// gespeicherten Song stehen. Sonst gälte ein Vorschlag als übernommen, dessen Noten mit einem Absturz verloren gingen.
import type { ProposalState } from "../../edit/proposals"
import type { Step } from "../history"
import { useStudio } from "../store"
import { proposalsApi } from "./api"
import { forgetReport, holds, keepReport, keptReports, type Trace } from "./kept"
import { loadProposals, serverSaid, useProposals } from "./store"

export const RETRY_MS = 10_000

interface Report {
  projectId: string
  songId: string
  state: ProposalState
  /** Darf hinaus. Falsch: wartet noch darauf, dass der Song gespeichert ist. */
  ready: boolean
  /** Block im Song, `null` beim Verwerfen und Zurückholen */
  trace: Trace | null
}
const reports = new Map<string, Report>()
let running = false
let timer: ReturnType<typeof setTimeout> | undefined

/** Was die Liste zeigt, solange der Server es noch nicht weiß */
function show(): void {
  const { songId } = useProposals.getState()
  useProposals.setState({ wanted: Object.fromEntries([...reports].filter(([, r]) => r.songId === songId).map(([id, r]) => [id, r.state])) })
}

const serverState = (id: string): ProposalState | undefined => useProposals.getState().items?.find((p) => p.id === id)?.state

function put(id: string, report: Report): void {
  reports.set(id, report)
  keepReport(report.songId, id, report)
}
/** Angekommen oder abgelehnt. Inzwischen kann schon die nächste Meldung zu demselben Vorschlag warten, die bleibt. */
function settled(id: string, report: Report): void {
  if (reports.get(id) !== report) return
  reports.delete(id)
  forgetReport(report.songId, id)
}

/** Schon anderswo gespeichert, etwa ein Liedtext. Der Song kann inzwischen gewechselt haben. */
export function told(projectId: string, songId: string, id: string, state: ProposalState): void {
  put(id, { projectId, songId, state, ready: true, trace: null })
  useProposals.setState({ failed: null })
  show()
  void send()
}

/** `trace`: Der Song gehört dazu, gemeldet wird erst, wenn er gespeichert ist. */
export function want(id: string, state: ProposalState, trace: Trace | null = null): void {
  const { projectId, song, status } = useStudio.getState()
  if (!song) return
  put(id, { projectId, songId: song.id, state, ready: !trace || status === "saved", trace })
  useProposals.setState({ failed: null })
  show()
  void send()
}

async function send(): Promise<void> {
  if (running) return
  running = true
  clearTimeout(timer)
  try {
    for (;;) {
      const next = [...reports].find(([, r]) => r.ready)
      if (!next) return
      const [id, report] = next
      const { projectId, songId, state } = report
      try {
        // Zwischen übernommen und verworfen führt der Weg auf dem Server nur über offen.
        const now = serverState(id)
        if (state !== "open" && now !== undefined && now !== "open" && now !== state) serverSaid(songId, await proposalsApi.report(projectId, songId, id, "open"))
        const said = await proposalsApi.report(projectId, songId, id, state)
        serverSaid(songId, said)
        settled(id, report)
        useProposals.setState({ failed: null })
      } catch (error) {
        const { status } = error as { status?: number }
        const waiting = error instanceof TypeError || (status !== undefined && (status >= 500 || status === 423 || status === 429))
        useProposals.setState({ failed: { error, waiting } })
        if (waiting) {
          timer = setTimeout(() => void send(), RETRY_MS)
          return
        }
        // Abgelehnt bleibt abgelehnt: Es gilt, was der Server sagt. Der Song bleibt, wie er ist.
        settled(id, report)
        void loadProposals()
      }
      show()
    }
  } finally {
    running = false
  }
}

/** Schritte im Verlauf, mit denen ein Vorschlag in den Song kam */
const steps = new WeakMap<Step, { id: string; trace: Trace }>()

/** Direkt nach dem Übernehmen: Der letzte Schritt im Verlauf gehört zu diesem Vorschlag. */
export function accepted(id: string, trace: Trace): void {
  const step = useStudio.getState().past.at(-1)
  if (step) steps.set(step, { id, trace })
  want(id, "accepted", trace)
}

/** Rückgängig und Wiederholen legen für jeden Schritt einen neuen an. Die Zuordnung wandert mit.
 * Eine neue Änderung kürzt den Verlauf genauso wie Wiederholen, nur steht der Vorschlag danach nicht im Song. */
function moved(from: Step | undefined, to: Step | undefined, state: ProposalState): void {
  const known = from && steps.get(from)
  const { song } = useStudio.getState()
  if (!known || !to || !song || (state === "accepted" && !holds(song, known.trace))) return
  steps.set(to, known)
  want(known.id, state, known.trace)
}

/**
 * Holt Meldungen nach, die vor dem Neuladen nicht hinausgingen. War der Song dazu noch nicht gespeichert, zählt, was jetzt in ihm
 * steht. Wartet noch ein geretteter Stand auf die Entscheidung des Nutzers, bleiben sie so lange liegen.
 */
function recover(): void {
  const { projectId, song, status, rescued } = useStudio.getState()
  if (!song || status !== "saved" || rescued.length > 0) return
  let any = false
  for (const [id, { state, ready, trace }] of keptReports(song.id)) {
    if (reports.has(id)) continue
    const now = ready || !trace ? state : holds(song, trace) ? "accepted" : "open"
    if (now === "open" && state === "accepted") {
      forgetReport(song.id, id)          // Die Noten kamen nie in den Song, der Server weiß es nicht anders.
      continue
    }
    put(id, { projectId, songId: song.id, state: now, ready: true, trace })
    any = true
  }
  if (!any) return
  show()
  void send()
}

useStudio.subscribe((now, before) => {
  // Erst danach: Wer einen geretteten Stand übernimmt, ändert den Song direkt nach dieser Nachricht.
  if (now.status === "saved" && (now.song?.id !== before.song?.id || before.status !== "saved" || now.rescued !== before.rescued)) queueMicrotask(recover)
  if (now.song?.id !== before.song?.id || (now.past.length === 0 && now.future.length === 0 && before.past.length + before.future.length > 0)) {
    // Ein anderer Stand ist offen: Was nie gespeichert wurde, ist mit dem alten weg und wird auch nicht gemeldet.
    for (const [id, r] of reports) if (!r.ready) reports.delete(id)
    show()
  } else if (now.past.length === before.past.length - 1 && now.future.length === before.future.length + 1) moved(before.past.at(-1), now.future.at(-1), "open")
  else if (now.past.length === before.past.length + 1 && now.future.length === before.future.length - 1 && now.song?.tracks === before.future.at(-1)?.song.tracks) moved(before.future.at(-1), now.past.at(-1), "accepted")
  if (now.status !== "saved" || before.status === "saved") return
  let any = false
  for (const [id, r] of reports) {
    if (r.ready || r.songId !== now.song?.id) continue
    put(id, { ...r, ready: true })
    any = true
  }
  if (any) void send()
})
