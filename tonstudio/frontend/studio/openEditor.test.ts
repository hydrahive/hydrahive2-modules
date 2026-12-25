// Doppelklick und Eingabetaste auf einen Block: Melodien zeigen ihre Noten, auch wenn gerade der Beatcomputer offen ist.
import { beforeEach, expect, it } from "vitest"
import { templateSong } from "../templates"
import type { MidiTrack, Song } from "../types"
import { useLower } from "./lowerStore"
import { openEditor } from "./openEditor"
import { select } from "./selection"
import { useStudio } from "./store"

const open = async (track: string, tab: "beat" | "piano") => {
  const song = { ...await templateSong("rock", "x"), id: "s", version: 1 } as Song
  useStudio.setState({ song })
  useLower.setState({ open: true, tab })
  select([(song.tracks.find((t) => t.id === track) as MidiTrack).parts[0].id])
  openEditor()
  return useLower.getState().tab
}
beforeEach(() => useLower.setState({ open: false }))

it("Melodie öffnet die Pianorolle, auch aus dem Beatcomputer heraus", async () => {
  expect(await open("lead", "beat")).toBe("piano")
  expect(await open("bass", "piano")).toBe("piano")
})
it("Schlagzeug öffnet den Beatcomputer", async () => {
  expect(await open("drums", "beat")).toBe("beat")
  expect(await open("drums", "piano")).toBe("beat")
})
