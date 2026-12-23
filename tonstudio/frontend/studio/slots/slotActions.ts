// Befehle für die Pattern-Plätze einer Spur. Neues landet immer auf dem ersten freien Platz und steht danach im Editor.
// Jeder Befehl ist ein Schritt im Verlauf. Gerechnet wird in edit/slots.ts.
import { barAt } from "../../core/bars"
import { fill, variation } from "../../edit/beat"
import { dropUnusedPatterns, SLOTS } from "../../edit/limits"
import { assignSlot, chainSlots, clearSlot, copyToSlot, deriveToSlot, newSlot } from "../../edit/slots"
import type { MidiTrack, SlotName, Song } from "../../types"
import { editSong } from "../blockActions"
import type { Roll } from "../piano/roll"
import { position } from "../player"
import { select } from "../selection"
import { showSlot } from "../slotView"
import { useStudio } from "../store"

/** So stark weicht eine Variante ab, siehe `variation` */
const AMOUNT = 0.5
const dice = () => Math.floor(Math.random() * 2 ** 31)

export const freeSlot = (track: MidiTrack): SlotName | undefined => SLOTS.find((slot) => track.slots?.[slot] === undefined)

/** Führt den Befehl aus und zeigt den Platz, wenn sich etwas geändert hat. */
function putOn(trackId: string, slot: SlotName | undefined, run: (slot: SlotName) => void): void {
  const before = useStudio.getState().song
  if (!before || !slot) return
  run(slot)
  const { song } = useStudio.getState()
  if (song && song !== before) showSlot({ songId: song.id, trackId, slot })
}

/** Öffnet einen Platz. Ein leerer bekommt ein leeres Pattern, einen Takt lang. */
export function openSlot(track: MidiTrack, slot: SlotName): void {
  const { song } = useStudio.getState()
  if (!song) return
  if (track.slots?.[slot] !== undefined) return showSlot({ songId: song.id, trackId: track.id, slot })
  putOn(track.id, slot, () => editSong("slot_new", (s) => newSlot(s, track.id, slot)))
}

/** Merkt das gezeigte Pattern. Seine Blöcke bleiben damit verbunden. */
export function keepOnSlot({ track, part }: Roll): void {
  const slot = freeSlot(track)
  if (slot) editSong("slot_keep", (s) => assignSlot(s, track.id, slot, part.pattern_id))
}

export const copySlotOf = ({ track, part }: Roll): void =>
  putOn(track.id, freeSlot(track), (slot) => editSong("slot_copy", (s) => copyToSlot(s, track.id, part.pattern_id, slot)))
export const varySlotOf = ({ track, part }: Roll): void =>
  putOn(track.id, freeSlot(track), (slot) => editSong("slot_vary", (s) => deriveToSlot(s, track.id, part.pattern_id, slot, (p) => variation({ ...p, kind: "drums" }, dice(), AMOUNT))))
export const fillSlotOf = ({ track, part }: Roll): void =>
  putOn(track.id, freeSlot(track), (slot) => editSong("slot_fill", (s) => deriveToSlot(s, track.id, part.pattern_id, slot, (p) => fill({ ...p, kind: "drums" }, dice()))))

/** Leert den Platz. Ein Pattern, das sonst nirgends vorkommt, ist damit gelöscht. */
export const emptySlot = (trackId: string, slot: SlotName): void => editSong("slot_clear", (s) => dropUnusedPatterns(clearSlot(s, trackId, slot)))

/** Takt, in dem der Abspielstrich steht */
export const chainStart = (song: Song): number => Math.round(barAt(song.signature_map, position()).start)
export const cleanChain = (text: string): string => text.toUpperCase().replace(/[\s,;-]/g, "")

/** Legt die Folge ab diesem Takt als Blöcke auf die Spur. Die neuen Blöcke sind danach ausgewählt. */
export function placeChain(trackId: string, text: string): void {
  const chain = cleanChain(text)
  const before = useStudio.getState().song
  if (!before || !chain) return
  editSong("slot_chain", (s) => {
    const next = chainSlots(s, trackId, chain, chainStart(s))
    return next === s ? s : dropUnusedPatterns(next)          // liegt sie schon da, räumt sie auch nichts auf
  })
  const { song } = useStudio.getState()
  if (!song || song === before) return
  // `chainSlots` hängt die Folge hinten an. Der Rest eines zerschnittenen Blocks ist auch neu, gehört aber nicht dazu.
  const track = song.tracks.find((t) => t.id === trackId)
  if (track?.kind === "midi") select(track.parts.slice(-chain.length).map((p) => p.id))
}
