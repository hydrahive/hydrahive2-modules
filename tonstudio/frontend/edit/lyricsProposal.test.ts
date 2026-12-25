import { expect, it } from "vitest"
import type { Section } from "../types"
import { lineDiff } from "./lineDiff"
import { lyricsMoved, unlinked, withoutTurning, type LyricsProposal } from "./lyricsProposal"

const abschnitt = (id: string, mark: string | null) => ({ id, name: id, kind: "verse", tick_start: 0, tick_end: 1, lyrics_section: mark }) as Section

it("Zeichen, die die Schreibrichtung umdrehen, zählen nicht als Änderung", () => {
  const vorschlag = { before: "Hallo\nWelt" } as LyricsProposal
  expect([lyricsMoved("Hal\u202elo\nWe\u2066lt", vorschlag), lyricsMoved("Hallo\nWelt", vorschlag), lyricsMoved("Hallo", vorschlag)]).toEqual([false, false, true])
  expect(lineDiff(withoutTurning("Hal\u202elo\nWe\u2066lt"), "Hallo\nWelt").map((x) => x.kind)).toEqual(["same", "same"])
})
it("nennt nur Abschnitte, deren Marke gerade verschwindet", () => {
  const alle = [abschnitt("a", "verse 1"), abschnitt("b", "chorus"), abschnitt("c", null), abschnitt("d", "schon weg")]
  expect(unlinked(alle, "[Verse 1]\nx\n[Chorus]\ny", "[Verse 1]\nx").map((s) => s.id)).toEqual(["b"])
})
