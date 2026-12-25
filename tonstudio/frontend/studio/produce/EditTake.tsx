import { Loader2, Wand2 } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { fmtDuration } from "../../api"
import type { EditKind, ProduceJob, Section, Song } from "../../types"
import { failureText } from "../failure"
import { PICK } from "../piano/ToolWindow"
import { useCompare } from "./compareStore"
import { EDIT_KINDS, editProblem, editPrompt, editSpans, fitsLonger, INSTRUMENT_IDS, LONGER, MAX_INSTRUMENT, type EditWish, type Instrument } from "./editPrompt"
import { newJobId, orderEdit, useProduce } from "./produceStore"
import { MAX_PROMPT, vocalsIn } from "./prompt"

/** So lange bleibt das Formular nach dem Bestellen gesperrt stehen: Der zweite Klick eines Doppelklicks träfe sonst, was darunter liegt. */
const CLOSE_MS = 600
const START: EditWish = { kind: "remove", instrument: { id: "drums", text: "" }, other: { id: "piano", text: "" }, sectionId: null, seconds: LONGER[0] }

/** Eine fertige Fassung ändern: was, womit, Auftrag im Wortlaut, Preis */
export function EditTake({ job, song, onClose }: { job: ProduceJob; song: Song; onClose: () => void }) {
  const { t, i18n } = useTranslation("tonstudio")
  const model = useProduce((s) => s.model), running = useProduce((s) => s.jobs.filter((j) => j.state === "running").length)
  const late = useCompare((s) => s.results[job.job_id]?.late ?? 0)
  const [wish, setWish] = useState(START)
  /** Von Hand geändert, `null`: der Vorschlag */
  const [own, setOwn] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  // Eine Kennung je Formular: Doppelklick und neuer Versuch nach einem Abbruch bestellen nie zweimal.
  const [jobId] = useState(newJobId)
  const sent = useRef(false), box = useRef<HTMLDivElement>(null)
  // Meist reicht es unter den Rand hinaus. Der Knopf, der es öffnet, ist weg, darum geht der Fokus mit.
  useEffect(() => { box.current?.focus({ preventScroll: true }); box.current?.scrollIntoView({ block: "start" }) }, [])
  const duration = job.result?.duration ?? 0, spans = editSpans(song, job, late), span = spans.find((x) => x.section.id === wish.sectionId) ?? spans[0]
  const problem = editProblem(wish, span, duration), prompt = own ?? (problem ? "" : editPrompt(wish, span, duration))
  const price = model?.price_usd ? model.price_usd.toLocaleString(i18n.language, { style: "currency", currency: "USD" }) : t("produce_price_unknown")
  // Was gewählt ist, steht auch im Auftrag: Eine neue Wahl ersetzt den von Hand geänderten.
  const change = (patch: Partial<EditWish>) => { setOwn(null); setWish((now) => ({ ...now, ...patch })) }
  const nameOf = ({ id, text }: Instrument) => (id === "own" ? text.trim() : t(`edit_instrument_${id}`))
  const partOf = ({ name, kind }: Section) => name || t(`kind_${kind}`)

  async function go() {
    if (sent.current) return
    sent.current = true
    setBusy(true)
    setError(null)
    const { kind } = wish
    try {
      await orderEdit(job, kind, prompt.trim(), t(`edit_name_${kind}`, { what: nameOf(wish.instrument), other: nameOf(wish.other), part: span ? partOf(span.section) : "", n: wish.seconds }), jobId)
      setTimeout(onClose, CLOSE_MS)
    } catch (e) {
      sent.current = false
      setBusy(false)
      setError(e)
    }
  }
  const instrument = (label: string, value: Instrument, set: (next: Instrument) => void) => <InstrumentPick label={label} value={value} onChange={set} />
  return (
    <div role="group" aria-label={t("edit_title", { name: job.name || t("produce_take") })} data-edit ref={box} tabIndex={-1} className="flex w-full scroll-mt-14 flex-col outline-none gap-2 border-t border-[rgb(var(--hh-s-rand,42_54_75))] pt-2 text-xs">
      <div role="group" aria-label={t("edit_what")} className="flex flex-wrap gap-1">
        {EDIT_KINDS.map((x: EditKind) => <CockpitButton key={x} className="px-1.5 py-0.5" tone={wish.kind === x ? "primary" : "default"} aria-pressed={wish.kind === x} onClick={() => change({ kind: x })}>{t(`edit_kind_${x}`)}</CockpitButton>)}
      </div>
      {wish.kind !== "section" && wish.kind !== "extend" && instrument(wish.kind === "swap" ? t("edit_old") : t("edit_instrument"), wish.instrument, (next) => change({ instrument: next }))}
      {wish.kind === "swap" && instrument(t("edit_new"), wish.other, (next) => change({ other: next }))}
      {wish.kind === "section" && spans.length > 0 && (
        <label className="flex items-center gap-2">{t("edit_part")}
          <select value={span?.section.id} onChange={(e) => change({ sectionId: e.target.value })} className={PICK}>{spans.map((x) => <option key={x.section.id} value={x.section.id}>{partOf(x.section)} ({fmtDuration(x.from).replace("–", "0:00")}–{fmtDuration(x.to)})</option>)}</select>
        </label>
      )}
      {wish.kind === "extend" && (
        <label className="flex items-center gap-2">{t("edit_longer")}
          <select value={wish.seconds} onChange={(e) => change({ seconds: Number(e.target.value) })} className={PICK}>{LONGER.map((n) => <option key={n} value={n} disabled={!fitsLonger(duration, n)}>{t("edit_seconds", { n, total: fmtDuration(duration + n) })}</option>)}</select>
        </label>
      )}
      {(wish.kind === "isolate" || wish.kind === "section") && <p data-edit-doubt className="text-amber-200">{wish.kind === "isolate" ? t("edit_doubt_isolate") : t("edit_doubt_section")}</p>}
      {(wish.kind === "isolate" || wish.kind === "extend") && <p>{wish.kind === "isolate" ? t("edit_scores_isolate") : t("edit_scores_extend")}</p>}
      {problem && own === null && <p role="status" className="text-amber-200">{t(`edit_problem_${problem}`)}</p>}
      <label className="flex flex-col gap-1">{t("edit_prompt")}
        <textarea rows={4} maxLength={MAX_PROMPT} value={prompt} onChange={(e) => setOwn(e.target.value)} className={`${PICK} resize-y`} />
      </label>
      {own !== null && <CockpitButton className="self-start px-1.5 py-0.5" onClick={() => setOwn(null)}>{t("produce_prompt_reset")}</CockpitButton>}
      {prompt.trim() !== "" && vocalsIn(prompt) !== false && <p data-edit-voice className="text-amber-200">{t("edit_voice")}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <CockpitButton tone="primary" data-edit-go className="flex items-center gap-1.5 px-2 py-1" disabled={busy || !model || running >= 4 || !prompt.trim() || (problem !== null && own === null)} onClick={() => void go()}>
          {busy ? <Loader2 size={12} aria-hidden className="animate-spin" /> : <Wand2 size={12} aria-hidden />}{t("edit_go", { price })}
        </CockpitButton>
        <CockpitButton className="px-2 py-1" disabled={busy} onClick={onClose}>{t("edit_cancel")}</CockpitButton>
        <span>{t("edit_keeps")}</span>
      </div>
      {error !== null && <p role="alert" className="text-rose-200">{failureText(error, i18n.language, t("offline"))}</p>}
    </div>
  )
}

function InstrumentPick({ label, value: { id, text }, onChange }: { label: string; value: Instrument; onChange: (next: Instrument) => void }) {
  const { t } = useTranslation("tonstudio")
  const field = useId()
  return (
    <div className="flex flex-wrap items-center gap-2"><label htmlFor={field}>{label}</label>
      <select id={field} value={id} onChange={(e) => onChange({ id: e.target.value as Instrument["id"], text })} className={PICK}>
        {INSTRUMENT_IDS.map((x) => <option key={x} value={x}>{t(`edit_instrument_${x}`)}</option>)}
        <option value="own">{t("edit_instrument_own")}</option>
      </select>
      {id === "own" && <input aria-label={t("edit_own", { label })} placeholder={t("edit_own_hint")} maxLength={MAX_INSTRUMENT} value={text} onChange={(e) => onChange({ id, text: e.target.value })} className={`${PICK} grow`} />}
    </div>
  )
}
