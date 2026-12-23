import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { attachDevices, connect, disconnect, support, useMidi } from "./access"
import { FakeAccess, fakeBrowser, FakeInput, settle } from "./fakeMidi.test.helper"

const hook = { message: vi.fn(), gone: vi.fn() }
const now = () => useMidi.getState()
const ids = () => now().devices.map((d) => d.id)
const failure = (name: string) => new DOMException("nein", name)

beforeEach(() => {
  attachDevices(hook)
  fakeBrowser(new FakeAccess())
  disconnect()
  vi.clearAllMocks()
})
afterEach(() => vi.unstubAllGlobals())

it("fragt erst beim Einschalten, einmal und ohne SysEx: off → asking → ready", async () => {
  const request = fakeBrowser(new FakeAccess(new FakeInput("a")))
  expect([now().state, request.mock.calls.length]).toEqual(["off", 0])
  const asked = connect()
  expect(now().state).toBe("asking")
  await connect()
  await asked
  expect([now().state, ids(), request.mock.calls]).toEqual(["ready", ["a"], [[{ sysex: false }]]])
})

it("ohne HTTPS und ohne Web MIDI steht der Grund fest, ohne dass gefragt wird", async () => {
  const request = fakeBrowser(new FakeAccess(), false)
  expect(support()).toBe("insecure")
  await connect()
  expect([now().state, request.mock.calls.length]).toEqual(["insecure", 0])
  fakeBrowser(null)
  expect(support()).toBe("unsupported")
  await connect()
  expect([now().state, now().broken]).toEqual(["unsupported", false])
})

it("abgelehnt und kaputtes MIDI-System sind verschieden, beides lässt sich noch einmal versuchen", async () => {
  for (const name of ["NotAllowedError", "SecurityError"]) {
    fakeBrowser(failure(name))
    await connect()
    expect([now().state, now().broken]).toEqual(["denied", false])
  }
  fakeBrowser(failure("InvalidStateError"))
  await connect()
  expect([now().state, now().broken]).toEqual(["unsupported", true])
  fakeBrowser(new FakeAccess())
  await connect()
  expect([now().state, now().broken]).toEqual(["ready", false])
})

it.each([false, true])("An- und Abstecken im Betrieb (Gerät verschwindet aus der Liste: %s)", async (forget) => {
  const a = new FakeInput("a"), b = new FakeInput("b"), access = new FakeAccess(a)
  fakeBrowser(access)
  await connect()
  access.plug(b)
  expect(ids()).toEqual(["a", "b"])
  access.unplug(a, forget)
  expect([ids(), hook.gone.mock.calls]).toEqual([["b"], [["a"]]])
  a.send([0x90, 60, 100])
  expect(hook.message).not.toHaveBeenCalled()
  access.plug(a)
  a.send([0x90, 60, 100], 12)
  expect(hook.message.mock.calls).toEqual([[expect.objectContaining({ id: "a" }), Uint8Array.of(0x90, 60, 100), 12]])
})

it("meldet dieselbe Liste nicht noch einmal", async () => {
  const access = new FakeAccess(new FakeInput("a"))
  fakeBrowser(access)
  await connect()
  await settle()
  const { devices } = now()
  access.onstatechange?.({})
  expect(now().devices).toBe(devices)
})

it("Gerätenamen sind Fremdtext: eine Zeile, ohne Steuerzeichen, begrenzt", async () => {
  fakeBrowser(new FakeAccess(new FakeInput("a", " Key\u0000\u202e\n Lab  61 "), new FakeInput("b", "🎹".repeat(200)), new FakeInput("c", null)))
  await connect()
  expect(now().devices.map((d) => d.name)).toEqual(["Key Lab 61", "🎹".repeat(80), ""])
})

it("ein belegtes Gerät ist als belegt markiert", async () => {
  const taken = new FakeInput("a"), access = new FakeAccess(taken, new FakeInput("b"))
  taken.taken = true
  fakeBrowser(access)
  await connect()
  await settle()
  expect(now().devices.map((d) => d.busy)).toEqual([true, false])
})

it("Ausschalten gibt die Geräte frei, auch wenn die Antwort erst danach kommt", async () => {
  const a = new FakeInput("a"), access = new FakeAccess(a)
  fakeBrowser(access)
  await connect()
  disconnect()
  expect([now().state, ids(), a.close.mock.calls.length, a.onmidimessage, access.onstatechange, hook.gone.mock.calls]).toEqual(["off", [], 1, null, null, [["a"]]])
  let answer = (_: FakeAccess) => undefined as void
  fakeBrowser(new Promise<FakeAccess>((done) => { answer = done }))
  const asked = connect()
  disconnect()
  answer(access)
  await asked
  expect([now().state, ids(), a.onmidimessage]).toEqual(["off", [], null])
})
