// Vorschlag im Auftrag, Inhalt wie in backend/proposal_model.py
import type { ArrangementProposal } from "../edit/arrangement"
import { MAX_TICK } from "../edit/limits"
import type { MixProposal } from "../edit/mixProposal"
import type { Proposal } from "../edit/proposals"
import { invalid, list, object, text, whole, type Loose } from "./fields"

/** Vorschläge, die etwas am Klang ändern */
export type AudibleProposal = Proposal | ArrangementProposal | MixProposal

/** Ein Liedtext ändert keinen Klang, den anzuhören wäre ein Versehen. */
export function readProposal(v: unknown): AudibleProposal | null {
  if (v === null) return null
  const proposal = object(v, "proposal")
  if (proposal.kind === "arrangement") {
    if (list(proposal.sections, "proposal.sections").length === 0) invalid("proposal.sections")
    list(proposal.sections, "proposal.sections").forEach((s, i) => object(s, `proposal.sections[${i}]`))
    list(proposal.order, "proposal.order").forEach((id, i) => text(id, `proposal.order[${i}]`))
  } else if (proposal.kind === "mix") list(proposal.changes, "proposal.changes").forEach((c, i) => readChange(c, `proposal.changes[${i}]`))
  else if (["beat", "bass", "melody", "accompaniment"].includes(proposal.kind as string)) readNotes(proposal)
  else invalid("proposal.kind")
  return proposal as unknown as AudibleProposal
}

function readChange(v: unknown, at: string): void {
  const change = object(v, at)
  if (change.kind !== "master") {
    if (change.kind !== "track" && change.kind !== "group") invalid(`${at}.kind`)
    text(change.id, `${at}.id`)
  }
  Object.entries(object(change.values, `${at}.values`)).forEach(([control, value], i) => {
    const { after } = object(value, `${at}.values[${i}]`)
    if (control === "mute" ? typeof after !== "boolean" : !Number.isFinite(after)) invalid(`${at}.values[${i}].after`)
  })
}

function readNotes(proposal: Loose): void {
  const target = object(proposal.target, "proposal.target"), pattern = object(proposal.pattern, "proposal.pattern")
  if (target.track_id === null) object(target.new_track, "proposal.target.new_track")
  else text(target.track_id, "proposal.target.track_id")
  whole(target.transpose, "proposal.target.transpose", -127, 127)
  whole(target.velocity_offset, "proposal.target.velocity_offset", -127, 127)
  whole(proposal.tick_start, "proposal.tick_start", 0, MAX_TICK)
  whole(proposal.length, "proposal.length", 1, MAX_TICK)
  whole(pattern.length, "proposal.pattern.length", 1, MAX_TICK)
  object(pattern.grid, "proposal.pattern.grid")
  list(pattern.notes, "proposal.pattern.notes").forEach((note, i) => list(note, `proposal.pattern.notes[${i}]`))
}
