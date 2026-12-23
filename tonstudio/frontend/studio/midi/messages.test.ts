import { describe, expect, it } from "vitest"
import { hears, parseMidi } from "./messages"

const events = (bytes: number[], channel = 0, running = 0) =>
  parseMidi(bytes, 1.5, running).messages.filter((m) => hears(channel, m.channel)).map((m) => m.event)
const on = (pitch: number, velocity: number) => ({ type: "on", pitch, velocity, time: 1.5 })
const off = (pitch: number) => ({ type: "off", pitch, time: 1.5 })
const cc = (controller: number, value: number) => ({ type: "cc", controller, value, time: 1.5 })

describe("Nachrichten", () => {
  it("Note an und aus, Anschlag 0 heißt aus", () => {
    expect(events([0x90, 60, 100])).toEqual([on(60, 100)])
    expect(events([0x80, 60, 64])).toEqual([off(60)])
    expect(events([0x90, 60, 0])).toEqual([off(60)])
  })
  it("Regler und Tonhöhenrad über den ganzen Bereich", () => {
    expect(events([0xb0, 1, 127])).toEqual([cc(1, 127)])
    const bend = (a: number, b: number) => events([0xe0, a, b])[0]
    expect([bend(0, 0), bend(0, 64), bend(127, 127)].map((e) => "value" in e && e.value)).toEqual([0, 8192, 16383])
  })
  it("„Alle Noten aus“ wird gemeldet, die übrigen Kanalbefehle sind keine Regler", () => {
    expect([120, 123, 124, 127].map((c) => events([0xb0, c, 0]))).toEqual(Array(4).fill([{ type: "release", time: 1.5 }]))
    expect([121, 122].flatMap((c) => events([0xb0, c, 0]))).toEqual([])
  })
  it("Programmwechsel und Tastendruck entfallen, danach geht es richtig weiter", () => {
    expect(events([0xc0, 5, 0xd0, 90, 0xa0, 60, 50, 0x90, 60, 100])).toEqual([on(60, 100)])
    expect(events([0xc0, 5, 6, 7, 0x90, 60, 100])).toEqual([on(60, 100)])
  })
})

describe("Strom", () => {
  it("laufender Status, im Paket und über Pakete hinweg", () => {
    expect(events([0x90, 60, 100, 64, 90, 60, 0])).toEqual([on(60, 100), on(64, 90), off(60)])
    const { running } = parseMidi([0x92, 60, 100], 0)
    expect(running).toBe(0x92)
    expect(parseMidi([64, 80], 1.5, running).messages).toEqual([{ channel: 3, event: on(64, 80) }])
  })
  it("Echtzeit-Nachrichten dürfen mitten in einer Note stehen", () => {
    expect(events([0xf8, 0x90, 0xfe, 60, 0xf8, 100, 0xff, 64, 90])).toEqual([on(60, 100), on(64, 90)])
  })
  it("SysEx und andere Systemnachrichten fallen heraus und beenden den laufenden Status", () => {
    expect(events([0xf0, 0x7e, 60, 0xf8, 100, 0xf7, 0x90, 60, 100])).toEqual([on(60, 100)])
    expect(events([0x90, 60, 100, 0xf2, 1, 2, 64, 90])).toEqual([on(60, 100)])
    expect(events([0xf0, 1, 2, 0x90, 60, 100])).toEqual([on(60, 100)])          // SysEx ohne Ende
    const open = parseMidi([0x90, 60, 100, 0xf0, 1, 2], 0)
    expect(events([64, 90, 0xf7], 0, open.running)).toEqual([])                  // SysEx über zwei Pakete
  })
  it("Kanal-Filter: 0 lässt alle durch, sonst nur einen, auch bei laufendem Status", () => {
    const bytes = [0x90, 60, 100, 0x91, 61, 100, 62, 100, 0x9f, 63, 100]
    expect(parseMidi(bytes, 0).messages.map((m) => m.channel)).toEqual([1, 2, 2, 16])
    expect(events(bytes, 2)).toEqual([on(61, 100), on(62, 100)])
    expect(events(bytes, 16)).toEqual([on(63, 100)])
  })
})

describe("Kaputtes", () => {
  it("abgeschnittene Nachrichten verfallen und verbinden sich nie mit dem nächsten Paket", () => {
    for (const bytes of [[], [0x90], [0x90, 60], [0xe0, 1]]) expect(events(bytes)).toEqual([])
    const { running } = parseMidi([0x90, 60], 0)
    expect(events([64, 90], 0, running)).toEqual([on(64, 90)])
    expect(events([0x90, 60, 0x90, 64, 90])).toEqual([on(64, 90)])
  })
  it("Datenbytes ohne Status entfallen", () => {
    expect(events([60, 100, 0xf7, 5, 0x90, 60, 100])).toEqual([on(60, 100)])
  })
  it("beliebige Bytes werfen nie und ergeben nur gültige Werte", () => {
    let seed = 7, running = 0
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16 & 255
    for (let i = 0; i < 3000; i++) {
      const parsed = parseMidi(Array.from({ length: next() % 9 }, next), 0, running)
      running = parsed.running
      for (const { channel, event } of parsed.messages) {
        expect(channel).toBeGreaterThanOrEqual(1)
        expect(channel).toBeLessThanOrEqual(16)
        if ("pitch" in event) expect(event.pitch).toBeLessThan(128)
        if (event.type === "on") expect(event.velocity).toBeGreaterThan(0)
        if (event.type === "cc") expect(event.controller).toBeLessThan(120)
        if (event.type === "bend") expect(event.value).toBeLessThan(16384)
      }
    }
  })
})
