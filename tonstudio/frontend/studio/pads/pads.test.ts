import { describe, expect, it } from "vitest"
import { firstPitch, movePads, PAD_CODES, PAD_COUNT, PAD_ORDER, touchVelocity } from "./padModel"
import { codeLabel } from "./useKeyLabels"

describe("16 Pads", () => {
  it("das erste Pad liegt unten links, jede Nummer kommt genau einmal vor", () => {
    expect(PAD_ORDER.slice(0, 4)).toEqual([12, 13, 14, 15])
    expect(PAD_ORDER.slice(-4)).toEqual([0, 1, 2, 3])
    expect([new Set(PAD_ORDER).size, new Set(PAD_CODES).size, PAD_CODES.length]).toEqual([16, 16, PAD_COUNT])
  })
  it("blättert um 16 Klänge oder eine Oktave und bleibt im MIDI-Bereich", () => {
    expect([firstPitch(true), movePads(36, true, 1), movePads(36, true, -1), movePads(48, false, 1)]).toEqual([36, 52, 20, 60])
    expect([movePads(4, true, -1), movePads(110, true, 1), movePads(112, false, 1)]).toEqual([0, 112, 112])
  })
  it("oben im Pad ist laut, unten leise, daneben zählt der Rand", () => {
    expect([touchVelocity(1), touchVelocity(0), touchVelocity(3), touchVelocity(-1)]).toEqual([127, 40, 127, 40])
  })
  it("ohne Auskunft des Browsers steht auf deutschen Tastaturen das Y unten links", () => {
    expect([codeLabel("KeyZ", true), codeLabel("KeyZ", false), codeLabel("Digit3", true), codeLabel("KeyY", true), codeLabel("Semicolon", true), codeLabel("Semicolon", false)]).toEqual(["Y", "Z", "3", "Z", "Ö", ";"])
  })
})
