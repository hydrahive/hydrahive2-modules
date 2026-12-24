import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { MAX_SAMPLE_BYTES, MAX_SAMPLE_S } from "../engine/samples"
import { isRecording, MAX_RECORDING_BYTES, MAX_RECORDING_S } from "./recording"

it("erkennt Aufnahmen vom Mikrofon am Ordner, nach derselben Liste wie der Server", () => {
  const { recording, other } = JSON.parse(readFileSync(join(__dirname, "../../tests/recording_paths.json"), "utf8")) as Record<string, string[]>
  expect(recording.filter((x) => !isRecording(x))).toEqual([])
  expect(other.filter(isRecording)).toEqual([])
  expect([recording.length, other.length].every((n) => n > 5)).toBe(true)
})

it("jede erlaubte Aufnahme lässt sich abspielen, auch wenn FLAC etwas größer wird als die Rohdaten", () => {
  expect(MAX_RECORDING_S).toBeLessThan(MAX_SAMPLE_S)
  expect(MAX_RECORDING_BYTES * 1.02 + 64 * 1024).toBeLessThan(MAX_SAMPLE_BYTES)
})
