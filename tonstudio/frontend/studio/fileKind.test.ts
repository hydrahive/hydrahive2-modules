import { expect, it } from "vitest"
import { fileKind } from "./fileKind"

const kind = (text: string, name = "x") => fileKind(Uint8Array.from(text, (c) => c.charCodeAt(0)), name)

it("der Inhalt entscheidet, sonst die Endung", () => {
  expect([kind("MThd\0\0", "falsch.xml"), kind("<?xml", "falsch.mid"), kind("\u00ef\u00bb\u00bf\n <score"), kind("PK\u0003\u0004"), kind("\u00ff\u00fe<\0")]).toEqual(["midi", "musicxml", "musicxml", "musicxml", "musicxml"])
  expect([kind("", "a.MXL"), kind("kaputt", "a.musicxml"), kind("", "a.mid"), kind("RIFF", "a.wav")]).toEqual(["musicxml", "musicxml", "midi", "midi"])
})
