import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { INTERVAL_MS, workerTicker } from "./ticker"

const fakeWorker = () => ({ postMessage: vi.fn(), terminate: vi.fn(), onmessage: null as null | (() => void),
  onerror: null as null | ((e: { preventDefault(): void }) => void) })
const open = (w: ReturnType<typeof fakeWorker>) => workerTicker(() => w as unknown as Worker)
const error = { preventDefault: () => undefined }

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe("Zeitgeber aus dem Worker", () => {
  it("überbrückt mit der Seite, bis der Worker taktet", () => {
    const w = fakeWorker(), tick = vi.fn(), t = open(w)
    t.start(tick)
    expect(w.postMessage).toHaveBeenLastCalledWith(INTERVAL_MS)
    vi.advanceTimersByTime(2 * INTERVAL_MS)
    expect(tick).toHaveBeenCalledTimes(2)
    w.onmessage!()
    vi.advanceTimersByTime(1000)
    expect(tick).toHaveBeenCalledTimes(3)
  })
  it("verschluckt einen Takt, der nach dem Anhalten noch ankommt", () => {
    const w = fakeWorker(), tick = vi.fn(), t = open(w)
    t.start(tick)
    t.stop()
    w.onmessage!()
    vi.advanceTimersByTime(1000)
    expect(tick).not.toHaveBeenCalled()
    expect(w.postMessage).toHaveBeenLastCalledWith(0)
  })
  it("gibt an die Seite zurück, wenn der Worker scheitert, auch mitten im Lauf", () => {
    const w = fakeWorker(), tick = vi.fn(), t = open(w)
    t.start(tick)
    w.onmessage!()
    w.onerror!(error)
    vi.advanceTimersByTime(4 * INTERVAL_MS)
    expect(tick).toHaveBeenCalledTimes(5)
    expect(w.terminate).toHaveBeenCalledTimes(1)
    t.stop()
    vi.advanceTimersByTime(1000)
    expect(tick).toHaveBeenCalledTimes(5)
  })
  it("taktet auch ganz ohne Worker", () => {
    const tick = vi.fn(), t = workerTicker(() => { throw new Error("gesperrt") })
    t.start(tick)
    vi.advanceTimersByTime(INTERVAL_MS)
    expect(tick).toHaveBeenCalledTimes(1)
    t.dispose()
  })
  it("beendet den Worker", () => {
    const w = fakeWorker(), tick = vi.fn(), t = open(w)
    t.start(tick)
    t.dispose()
    vi.advanceTimersByTime(1000)
    expect(w.terminate).toHaveBeenCalledTimes(1)
    expect(tick).not.toHaveBeenCalled()
  })
})
