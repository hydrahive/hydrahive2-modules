// Meldet dem Server, was aus einem Vorschlag wurde. Der Song geht vor: Übernommen meldet der Browser erst, wenn die Noten im
// gespeicherten Song stehen. Sonst gälte ein Vorschlag als übernommen, dessen Noten mit einem Absturz verloren gingen.
import type { ProposalState } from "../../edit/proposals"
import type { Step } from "../history"
import { useStudio } from "../store"
import { proposalsApi } from "./api"
import { loadProposals, serverSaid, useProposals } from "./store"

export const RETRY_MS = 10_000

interface Report {
  projectId: string
  songId: string
  state: ProposalState
  /** Darf hinaus. Falsch: wartet noch darauf, dass der Song gespeichert ist. */
  ready: boolean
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

/** `afterSave`: erst melden, wenn der Song gespeichert ist */
export function want(id: string, state: ProposalState, afterSave: boolean): void {
  const { projectId, song, status } = useStudio.getState()
  if (!song) return
  reports.set(id, { projectId, songId: song.id, state, ready: !afterSave || status === "saved" })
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
        if (reports.get(id) === report) reports.delete(id)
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
        if (reports.get(id) === report) reports.delete(id)
        void loadProposals()
      }
      show()
    }
  } finally {
    running = false
  }
}

/** Schritte im Verlauf, mit denen ein Vorschlag in den Song kam */
const steps = new WeakMap<Step, string>()

/** Direkt nach dem Übernehmen: Der letzte Schritt im Verlauf gehört zu diesem Vorschlag. */
export function accepted(id: string): void {
  const step = useStudio.getState().past.at(-1)
  if (step) steps.set(step, id)
  want(id, "accepted", true)
}

/** Rückgängig und Wiederholen legen für jeden Schritt einen neuen an. Die Zuordnung wandert mit. Eine neue Änderung kürzt den Verlauf genauso wie Wiederholen, nur kommen dabei andere Spuren heraus. */
function moved(from: Step | undefined, to: Step | undefined, state: ProposalState): void {
  const id = from && steps.get(from)
  if (id === undefined || !to) return
  steps.set(to, id)
  want(id, state, true)
}

useStudio.subscribe((now, before) => {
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
    reports.set(id, { ...r, ready: true })
    any = true
  }
  if (any) void send()
})
