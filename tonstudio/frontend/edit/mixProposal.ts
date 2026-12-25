// Vorgeschlagener Mix (`MixProposal` in backend/proposal_model.py, `changes` in backend/mix_changes.py) als reine Funktion für
// `useStudio.change`. Gesetzt werden nur die genannten Regler, mit denselben Funktionen wie am Mischpult: So gelten dieselben
// Grenzen und Rundungen, und was in Grundstellung steht, fehlt an den richtigen Stellen. Wie dort geht das auch bei
// eingefrorenen Spuren, denn ihr fertig gerechneter Klang läuft durch denselben Kanalzug.
import { setGain, setPan, toggleMute } from "../studio/trackEdits"
import type { Song } from "../types"
import { knobValue, type AutomationOwner } from "./automation"
import type { SendName } from "./effectModel"
import { setSend } from "./effects"
import { EditError } from "./errors"
import { setGroupGain, setGroupPan, setMasterGain, toggleGroupMute } from "./groups"
import type { ProposalBase } from "./proposals"

/** Regler mit Zahlen heißen wie in der Automation. */
export type MixKnob = "gain_db" | "pan" | `sends.${SendName}`
export type MixControl = MixKnob | "mute"
export interface ValueChange<T> {
  /** Stand beim Ablegen */
  before: T
  after: T
}
/** Nur die Regler, die sich ändern */
export type MixValues = { [K in MixKnob]?: ValueChange<number> } & { mute?: ValueChange<boolean> }
/** An der Summe gibt es nur `gain_db`. */
export type MixChange = { kind: "track" | "group"; id: string; values: MixValues } | { kind: "master"; id: null; values: Pick<MixValues, "gain_db"> }

/** Wie auf dem Server, in Liste und Einzelansicht gleich */
export interface MixProposal extends ProposalBase {
  kind: "mix"
  /** Jedes Ziel höchstens einmal */
  changes: MixChange[]
}

export const isMix = <T extends { kind: string }>(proposal: T): proposal is Extract<T, { kind: "mix" }> => proposal.kind === "mix"

const ownerOf = (change: MixChange): AutomationOwner => (change.kind === "master" ? { kind: "master" } : { kind: change.kind, id: change.id })
const mutedNow = (song: Song, change: MixChange): boolean | undefined =>
  (change.kind === "track" ? song.tracks : change.kind === "group" ? song.groups : undefined)?.find((x) => x.id === change.id)?.mute
/** Stellung im Song, `undefined`: Das Ziel oder den Regler gibt es nicht. */
const valueNow = (song: Song, change: MixChange, control: MixControl): number | boolean | undefined =>
  (control === "mute" ? mutedNow(song, change) : knobValue(song, ownerOf(change), control))

/** Was dem Übernehmen im Weg steht: Eine genannte Spur oder Gruppe gibt es nicht mehr. */
export const mixProblem = (song: Song, { changes }: MixProposal): EditError | null =>
  changes.some((c) => knobValue(song, ownerOf(c), "gain_db") === undefined) ? new EditError("proposal_channel", 0) : null

/** Der Song mit den vorgeschlagenen Werten. Was der Vorschlag nicht nennt, bleibt dasselbe Objekt. */
export function withMixProposal(song: Song, proposal: MixProposal): Song {
  const problem = mixProblem(song, proposal)
  if (problem) throw problem
  return proposal.changes.reduce(withChange, song)
}

function withChange(song: Song, change: MixChange): Song {
  if (change.kind === "master") return change.values.gain_db ? setMasterGain(song, change.values.gain_db.after) : song
  const { kind, id, values: { gain_db, pan, mute, "sends.reverb": reverb, "sends.echo": echo } } = change
  const track = kind === "track"
  let next = song
  if (gain_db) next = (track ? setGain : setGroupGain)(next, id, gain_db.after)
  if (pan) next = (track ? setPan : setGroupPan)(next, id, pan.after)
  if (reverb) next = setSend(next, { kind, id }, "reverb", reverb.after)
  if (echo) next = setSend(next, { kind, id }, "echo", echo.after)
  if (mute && mutedNow(next, change) !== mute.after) next = (track ? toggleMute : toggleGroupMute)(next, id)
  return next
}

export interface MovedControl {
  change: MixChange
  control: MixControl
  before: number | boolean
  now: number | boolean
}
/** Genannte Regler, die seit dem Ablegen jemand bewegt hat. Ziele, die es nicht mehr gibt, meldet `mixProblem`. */
export const movedSince = (song: Song, { changes }: MixProposal): MovedControl[] =>
  changes.flatMap((change) => (Object.entries(change.values) as [MixControl, ValueChange<number | boolean>][]).flatMap(([control, { before }]) => {
    const now = valueNow(song, change, control)
    return now === undefined || now === before ? [] : [{ change, control, before, now }]
  }))
