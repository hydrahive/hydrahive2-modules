// Vorschläge im Studio: laden, entscheiden, melden, anhören. Server und Wiedergabe sind nachgebildet, den Ton misst der Browserlauf.
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Proposal, ProposalState } from "../../edit/proposals"
import { addTrack } from "../../edit/tracks"
import type { MidiTrack, Song } from "../../types"

const server = vi.hoisted(() => ({ states: {} as Record<string, string>, calls: [] as string[], down: false, hold: null as Promise<void> | null, lyrics: "" }))
const vorschlag = (id: string, state = "open"): Proposal => ({
  id, state: state as ProposalState, kind: "bass", title: id, reason: "", target: { track_id: "t1", new_track: null, transpose: 0, velocity_offset: 0 }, tick_start: 1920, length: 1920, song_version: 1,
  pattern: { name: id, kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes: [[0, 480, 40, 90]], events: [] }, origin: { agent_id: "", agent: "A", session_id: "", user: "", created_at: "" }, updated_at: "",
})
/** Die neue Art, wie der Server sie in die Liste stellt: ohne Spur, Stelle und Noten */
const ablauf = () => ({ id: "ablauf", state: server.states.ablauf ?? "open", kind: "arrangement", title: "Kürzer", reason: "", song_version: 1, sections: [{ id: "s1", name: "", tick_start: 0, tick_end: 1920 }], order: ["s1", "s1"], origin: vorschlag("x").origin, updated_at: "" })
/** Liedtext in der Liste: nur Zeilenzahlen, weder Spur noch Ablauf */
const liedtext = () => ({ id: "liedtext", state: server.lyrics, kind: "lyrics", title: "Vers", reason: "", song_version: 1, lines: 2, lines_before: 1, origin: vorschlag("x").origin, updated_at: "" })
/** Mix: steht ganz in der Liste, die Oberfläche kennt ihn noch nicht */
const mix = () => ({ id: "mix", state: server.states.mix, kind: "mix", title: "Luft", reason: "", song_version: 1, changes: [{ kind: "track", id: "t1", values: { gain_db: { before: 0, after: -6 } } }], origin: vorschlag("x").origin, updated_at: "" })
const text = vi.hoisted(() => ({ version: 1, text: "Alt", fail: 0, lost: false, hold: null as Promise<void> | null }))
vi.mock("../../api", () => ({ tonstudioApi: {
  lyrics: async () => ({ version: text.version, text: text.text }),
  saveLyrics: async (_p: string, _s: string, next: string, expected: number) => {
    await text.hold
    if (text.fail) throw Object.assign(new Error("kaputt"), { status: text.fail })
    if (next !== text.text) { if (expected !== text.version) throw Object.assign(new Error("Konflikt"), { status: 409 }); text.version++; text.text = next }
    if (text.lost) throw new TypeError("weg")
    return { version: text.version, text: text.text }
  },
} }))
const kurz = (id: string) => { const { pattern, ...rest } = vorschlag(id, server.states[id]); return { ...rest, notes: pattern.notes.length, pattern_length: pattern.length } }
vi.mock("./api", () => ({ proposalsApi: {
  list: async (_: string, song: string) => { server.calls.push(`list ${song}`); const now = Object.keys(server.states).filter((id) => id !== "ablauf" && id !== "mix").map(kurz), umgestellt = server.states.ablauf ? [ablauf()] : []; await server.hold; if (server.down) throw new TypeError("weg"); return { proposals: song === "s" ? [...(server.states.mix ? [mix()] : []), ...(server.lyrics ? [liedtext()] : []), ...umgestellt, ...now] : [], unreadable: 0 } },
  get: async (_: string, song: string, id: string) => { server.calls.push(`get ${id}`); if (server.down) throw new TypeError("weg"); await server.hold; if (id === "liedtext") return { ...liedtext(), text: "Neu\nZwei", before: "Alt" }; if (id === "mix") return mix(); return id === "ablauf" ? ablauf() : { ...vorschlag(id, server.states[id]), song } },
  report: async (_: string, __: string, id: string, state: string) => {
    server.calls.push(`${id} ${state}`)
    if (server.down) throw new TypeError("weg")
    if (id === "liedtext") { server.lyrics = state; return { ...liedtext(), changed: true } }
    const changed = server.states[id] !== state
    server.states[id] = state
    return { ...(id === "ablauf" ? ablauf() : id === "mix" ? mix() : kurz(id)), changed }
  },
} }))
const player = vi.hoisted(() => ({ layer: null as ((s: unknown) => unknown) | null, order: null as unknown, sought: [] as number[], stops: 0 }))
vi.mock("../player", async () => {
  const { create } = await import("zustand")
  const usePlayer = create(() => ({ state: "stopped", loading: false }))
  return {
    usePlayer, setSuggestion: (next: never, order: unknown = null, to?: number) => { player.layer = next; player.order = order; if (to !== undefined) player.sought.push(to) }, seekSounding: (tick: number) => { player.sought.push(tick) }, resend: () => undefined, seek: (tick: number) => { player.sought.push(tick) }, loadAudio: async () => null,
    play: async () => usePlayer.setState({ state: "playing" }), stop: () => { player.stops++; usePlayer.setState({ state: "stopped" }) },
    setOtherMix: () => undefined, attachSuggestion: () => undefined, dropSuggestion: () => undefined, soundingTick: () => 0, attachLive: () => undefined, attachWatch: () => undefined, setOpenEnd: () => undefined, position: () => 0, playedPosition: () => 0, setOverlay: () => undefined,
  }
})
const { useStudio } = await import("../store")
const { usePlayer } = await import("../player")
const { editLyrics, loadLyrics, saveLyrics, useLyrics } = await import("../lyrics/lyricsStore")
const { useEditNotice } = await import("../blockActions")
const { useRecorder } = await import("../record/recorderState")
const { loadProposals, openCount, stateOf, useProposals } = await import("./store")
const { acceptProposal, discardProposal, restoreProposal } = await import("./actions")
const { listen, setAlone, useListen } = await import("./listen")
const { RETRY_MS } = await import("./report")
const { keepReport, keptReports } = await import("./kept")

const lied = (id = "s"): Song => addTrack({ id, version: 1, title: "T", tracks: [], patterns: {}, sections: [], chords: [], tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], master: {} } as unknown as Song, { kind: "midi", name: "Bass" })
const st = () => useStudio.getState()
const bloecke = (s: Song | null = st().song) => (s!.tracks[0] as MidiTrack).parts.length
const ruhe = () => vi.advanceTimersByTimeAsync(1)
/** Als hätte der Server den Song gespeichert */
const gespeichert = async () => { useStudio.setState({ status: "saved" }); await ruhe() }
const steht = (id: string) => { const { items, wanted } = useProposals.getState(); return stateOf(items!.find((p) => p.id === id)!, wanted) }

const ablage = new Map<string, string>()
vi.stubGlobal("localStorage", {
  get length() { return ablage.size }, key: (i: number) => [...ablage.keys()][i] ?? null, getItem: (k: string) => ablage.get(k) ?? null,
  setItem: (k: string, v: string) => { ablage.set(k, v) }, removeItem: (k: string) => { ablage.delete(k) },
})

beforeEach(async () => {
  vi.useFakeTimers(); ablage.clear()
  Object.assign(server, { states: { a: "open", b: "open" }, down: false, hold: null, lyrics: "" }); Object.assign(text, { version: 1, text: "Alt", fail: 0, lost: false, hold: null }); useLyrics.setState({ songs: {} })
  useStudio.setState({ song: null, status: "saved", past: [], future: [] }); useStudio.setState({ projectId: "p", song: lied() })
  usePlayer.setState({ state: "stopped" }); useRecorder.setState({ state: "off" }); setAlone(false)
  await loadProposals(); server.calls = []; player.sought = []; player.stops = 0
})

describe("Übernehmen und melden", () => {
  it("ein Schritt im Verlauf, gemeldet erst nach dem Speichern; Rückgängig und Wiederholen melden mit", async () => {
    expect(await acceptProposal("a")).toBe(true)
    expect([bloecke(), st().past.map((x) => x.label), steht("a"), server.states.a, openCount(useProposals.getState())]).toEqual([1, ["proposal"], "accepted", "open", 1])
    await gespeichert(); expect(server.states.a).toBe("accepted")
    st().undo(); expect([bloecke(), steht("a")]).toEqual([0, "open"]); await gespeichert(); expect(server.states.a).toBe("open")
    st().redo(); expect([bloecke(), steht("a")]).toEqual([1, "accepted"]); await gespeichert(); expect(server.states.a).toBe("accepted")
    st().undo(); st().change("title", (s) => ({ ...s, title: "Neu" })); await gespeichert(); expect([server.states.a, steht("a")]).toEqual(["open", "open"])
  })
  it("Doppelklick setzt die Noten einmal, und was woanders entschieden ist, kommt nicht in den Song", async () => {
    expect(await Promise.all([acceptProposal("a"), acceptProposal("a")])).toEqual([true, false])
    server.states.b = "discarded"
    expect([await acceptProposal("b"), bloecke(), useEditNotice.getState().hint]).toEqual([false, 1, "proposal_decided"])
  })
  it("ohne Verbindung bleibt der Song richtig, und die Meldung geht später hinaus", async () => {
    await acceptProposal("a"); server.down = true; await gespeichert()
    expect([bloecke(), steht("a"), server.states.a, useProposals.getState().failed?.waiting]).toEqual([1, "accepted", "open", true])
    server.down = false; await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect([server.states.a, useProposals.getState().failed, useProposals.getState().wanted]).toEqual(["accepted", null, {}])
  })
  it("verwerfen und zurückholen ändern den Song nicht", async () => {
    const vorher = st().song
    discardProposal("a"); await ruhe(); expect([server.states.a, steht("a")]).toEqual(["discarded", "discarded"])
    restoreProposal("a"); await ruhe(); expect([server.states.a, st().song === vorher, st().past]).toEqual(["open", true, []])
  })
})

describe("Meldungen nach dem Neuladen", () => {
  /** Als wäre die Seite neu geladen: Im Speicher ist nichts mehr, in der Ablage des Browsers liegt, was dort lag. */
  const neuGeladen = async (song: Song, rescued: unknown[] = []) => {
    useStudio.setState({ song: null, past: [], future: [], status: "saved", rescued: [] }); useStudio.setState({ song, rescued: rescued as never }); await ruhe()
  }
  const uebernommen = async () => { await acceptProposal("a"); const { song } = st(); return song! }
  it("war der Song gespeichert, geht sie nach und der Vorschlag bleibt übernommen", async () => {
    const song = await uebernommen(); server.down = true; await gespeichert(); const liegt = new Map(ablage)
    expect(keptReports("s").map(([id, k]) => [id, k.state, k.ready])).toEqual([["a", "accepted", true]])
    server.down = false; await vi.advanceTimersByTimeAsync(RETRY_MS); expect([server.states.a, ablage.size]).toEqual(["accepted", 0])
    server.states.a = "open"; for (const [k, v] of liegt) ablage.set(k, v)
    await neuGeladen(song); expect([server.states.a, ablage.size]).toEqual(["accepted", 0])
  })
  it("brach es vor der Antwort auf das Speichern ab, zählt, was im Song steht", async () => {
    const leer = lied(), song = await uebernommen(); expect(keptReports("s")[0][1].ready).toBe(false)
    const liegt = new Map(ablage)
    await neuGeladen(song); expect([server.states.a, ablage.size]).toEqual(["accepted", 0])
    server.states.a = "open"; for (const [k, v] of liegt) ablage.set(k, v)
    await neuGeladen(leer); expect([server.states.a, ablage.size]).toEqual(["open", 0])
  })
  it("ein fremder Block mit denselben Kennungen gilt nicht als übernommen", async () => {
    const song = await uebernommen(); const [id] = Object.keys(song.patterns)
    await neuGeladen({ ...song, patterns: { [id]: { ...song.patterns[id], name: "Fremd" } } }); expect([server.states.a, ablage.size]).toEqual(["open", 0])
  })
  it("wartet auf die Entscheidung über einen geretteten Stand", async () => {
    const leer = lied(), song = await uebernommen()
    await neuGeladen(leer, [{ song }]); expect([server.states.a, ablage.size]).toEqual(["open", 1])
    useStudio.setState({ rescued: [] }); useStudio.setState({ song, status: "dirty" }); await ruhe(); expect(ablage.size).toBe(1)
    await gespeichert(); expect([server.states.a, ablage.size]).toEqual(["accepted", 0])
  })
  it("Kaputtes in der Ablage verschwindet, Meldungen zu anderen Songs bleiben liegen", async () => {
    ablage.set("tonstudio-proposal-s-x", "{"); ablage.set("tonstudio-proposal-s-y", '{"state":"weg"}'); keepReport("zwei", "z", { state: "discarded", ready: true, trace: null })
    expect([keptReports("s"), [...ablage.keys()]]).toEqual([[], ["tonstudio-proposal-zwei-z"]])
  })
})

describe("Songablauf", () => {
  const mitAblauf = async (mehr: Partial<Song> = {}) => {
    const song = lied(); const teil = { id: "s1", name: "", kind: "verse" as const, tick_start: 0, tick_end: 1920, lyrics_section: null }
    server.states = { ablauf: "open", a: "open" }
    useStudio.setState({ song: null }); useStudio.setState({ song: { ...song, score: { ref: null }, sections: [teil], tracks: song.tracks.map((t) => ({ ...t, frozen: true }) as MidiTrack), ...mehr } as unknown as Song })
    await loadProposals(); server.calls = []; return st().song!
  }
  it("übernehmen stellt auch Songs mit eingefrorenen Spuren um, Rückgängig und Wiederholen melden mit", async () => {
    await mitAblauf(); expect(openCount(useProposals.getState())).toBe(2)
    expect([await acceptProposal("ablauf"), st().song!.sections.map((x) => x.tick_start), st().past.map((x) => x.label), server.states.ablauf]).toEqual([true, [0, 1920], ["section_proposal"], "open"])
    await gespeichert(); expect(server.states.ablauf).toBe("accepted")
    st().undo(); await gespeichert(); expect([st().song!.sections.length, server.states.ablauf]).toEqual([1, "open"])
    st().redo(); await gespeichert(); expect(server.states.ablauf).toBe("accepted")
  })
  it("ändern sich dabei keine Spuren, gilt eine neue Änderung nach Rückgängig trotzdem nicht als Wiederholen", async () => {
    await mitAblauf(); await acceptProposal("ablauf"); await gespeichert(); st().undo(); await gespeichert()
    st().change("title", (x) => ({ ...x, title: "Neu" })); await gespeichert(); expect([server.states.ablauf, st().song!.sections.length]).toEqual(["open", 1])
  })
  it("nach dem Neuladen zählt, ob der Song umgestellt ist", async () => {
    const vorher = await mitAblauf(); await acceptProposal("ablauf"); const danach = st().song!, liegt = new Map(ablage)
    const neu = async (song: Song) => { useStudio.setState({ song: null, past: [], future: [], status: "saved" }); useStudio.setState({ song }); await ruhe() }
    await neu(danach); expect([server.states.ablauf, ablage.size]).toEqual(["accepted", 0])
    server.states.ablauf = "open"; for (const [k, v] of liegt) ablage.set(k, v)
    await neu(vorher); expect([server.states.ablauf, ablage.size]).toEqual(["open", 0])
  })
  it("anhören ab der Änderung oder ab einem Abschnitt, ein zweiter Abschnitt springt nur", async () => {
    await mitAblauf(); st().change("track_thaw", (x) => ({ ...x, tracks: x.tracks.map((t) => ({ ...t, frozen: undefined }) as MidiTrack) })); const vorher = st().song
    await listen("ablauf"); expect([(player.layer!(st().song) as Song).sections.length, player.order !== null, player.sought, st().song === vorher]).toEqual([2, true, [0], true])
    await listen("ablauf", 1); expect([useListen.getState().id, player.sought, player.stops]).toEqual(["ablauf", [0, 1920], 0])
    await listen("a"); expect([useListen.getState().id, player.order]).toEqual(["a", null]); await listen("a")
    await listen("ablauf", 1); expect(player.sought.at(-1)).toBe(1920)
  })
  it("ändern sich die Abschnitte, endet das Anhören mit Grund, und übernehmen geht nicht mehr", async () => {
    await mitAblauf(); await listen("ablauf"); st().change("section_rename", (x) => ({ ...x, sections: x.sections.map((y) => ({ ...y, name: "Neu" })) }))
    expect([player.layer, (useEditNotice.getState().error as { code?: string }).code]).toEqual([null, "proposal_sections"])
    const { song } = st(); expect([await acceptProposal("ablauf"), st().song === song, server.states.ablauf]).toEqual([false, true, "open"])
  })
  it("Länge vorher und nachher und was wegfällt", async () => {
    const { arrangementFacts, minutes } = await import("./arrangementFacts")
    const song = await mitAblauf(), zwei = { ...ablauf(), sections: [{ id: "s1", name: "A", tick_start: 0, tick_end: 1920 }, { id: "s2", name: "B", tick_start: 3840, tick_end: 5760 }], order: ["s1", "s1"] } as never
    const f = arrangementFacts(song, zwei); expect([f.before, f.after, f.dropped.map((x) => x.id), minutes(83.4), minutes(59.6)]).toEqual([6, 8, ["s2"], "1:23", "1:00"])
  })
})

describe("Laden", () => {
  it("eine verspätete Antwort des vorigen Songs zählt nicht, ein Fehler lässt die Liste stehen", async () => {
    let los = () => {}
    server.hold = new Promise((r) => { los = r }); const alt = loadProposals()
    useStudio.setState({ song: lied("zwei") }); server.hold = null; await loadProposals(); los(); await alt
    expect([useProposals.getState().songId, useProposals.getState().items]).toEqual(["zwei", []])
    server.down = true; await loadProposals()
    expect([useProposals.getState().items, useProposals.getState().error instanceof TypeError]).toEqual([[], true])
  })
})

describe("Noten für die Zeitachse", () => {
  it("holt die der offenen Vorschläge einmal, die der erledigten nicht", async () => {
    server.states.b = "discarded"
    const nichts = { addEventListener: () => undefined, removeEventListener: () => undefined }
    vi.stubGlobal("document", { ...nichts, visibilityState: "visible" }); vi.stubGlobal("window", nichts)
    const { watchProposals } = await import("./store"); const ende = watchProposals(); await ruhe(); await loadProposals(); await ruhe()
    expect([server.calls.filter((c) => c.startsWith("get")), Object.keys(useProposals.getState().full)]).toEqual([["get a"], ["a"]])
    restoreProposal("b"); await ruhe(); expect(Object.keys(useProposals.getState().full)).toEqual(["a", "b"])
    useStudio.setState({ song: lied("zwei") }); expect(useProposals.getState().full).toEqual({}); await ruhe(); ende(); vi.stubGlobal("document", undefined); vi.stubGlobal("window", undefined)
  })
})

describe("Anhören", () => {
  const gehoert = () => (player.layer ? player.layer(st().song) : st().song) as Song
  it("klingt an seiner Stelle, ohne im Song zu stehen; derselbe Klick beendet es", async () => {
    const vorher = st().song
    await listen("a"); expect([bloecke(gehoert()), player.sought, usePlayer.getState().state, st().song === vorher, st().past, st().status]).toEqual([1, [1920], "playing", true, [], "saved"])
    expect(gehoert()).toBe(gehoert())
    setAlone(true); expect(gehoert().tracks[0].solo).toBe(true)
    await listen("a"); expect([player.layer, useListen.getState().id, player.stops]).toEqual([null, null, 1])
  })
  it("lief der Song schon, läuft er danach weiter; Stopp und Songwechsel beenden es", async () => {
    usePlayer.setState({ state: "playing" })
    await listen("a"); await listen("b"); await listen("b"); expect([player.stops, player.layer]).toEqual([0, null])
    await listen("a"); usePlayer.setState({ state: "stopped" }); expect([player.layer, useListen.getState().id]).toEqual([null, null])
    await listen("a"); useStudio.setState({ song: lied("zwei") }); expect(player.layer).toBeNull()
  })
  it("Übernehmen und Verwerfen beenden es", async () => {
    await listen("a"); await acceptProposal("a"); expect([player.layer, bloecke()]).toEqual([null, 1])
    await listen("b"); discardProposal("b"); expect(player.layer).toBeNull()
  })
  it("passt er nach einer Änderung nicht mehr, endet es und sagt warum", async () => {
    await listen("a"); st().change("transpose", (s) => ({ ...s, tracks: s.tracks.map((t) => ({ ...t, transpose: 100 }) as MidiTrack) }))
    expect([player.layer, useListen.getState().id, (useEditNotice.getState().error as { code?: string } | null)?.code]).toEqual([null, null, "proposal_pitch"])
  })
  it("nicht während einer Aufnahme, und eine beginnende Aufnahme beendet es, ohne sie anzuhalten", async () => {
    useRecorder.setState({ state: "recording" }); await listen("a"); expect([player.layer, useEditNotice.getState().hint]).toEqual([null, "proposal_busy"])
    useRecorder.setState({ state: "off" }); await listen("a"); expect(player.layer).not.toBeNull()
    useRecorder.setState({ state: "waiting" }); expect([player.layer, player.stops]).toEqual([null, 0])
  })
  it("lädt er noch und der Song wechselt, spielt nichts los", async () => {
    let los = () => {}
    server.hold = new Promise((r) => { los = r }); const warten = listen("a")
    useStudio.setState({ song: lied("zwei") }); los(); await warten
    expect([player.layer, useListen.getState().id, usePlayer.getState().state]).toEqual([null, null, "stopped"])
  })
})

describe("Vorgeschlagener Liedtext", () => {
  const entwurf = () => useLyrics.getState().songs.s
  beforeEach(async () => { server.lyrics = "open"; await loadProposals(); await loadLyrics("p", "s"); server.calls = [] })
  it("zählt mit, wird nicht als Noten geholt und lässt sich nicht anhören", async () => {
    const nichts = { addEventListener: () => undefined, removeEventListener: () => undefined }
    vi.stubGlobal("document", { ...nichts, visibilityState: "visible" }); vi.stubGlobal("window", nichts)
    const { watchProposals } = await import("./store"); const ende = watchProposals(); await ruhe(); ende(); vi.stubGlobal("document", undefined); vi.stubGlobal("window", undefined)
    expect([openCount(useProposals.getState()), Object.keys(useProposals.getState().full), server.calls.includes("get liedtext")]).toEqual([3, ["a", "b"], false])
    await listen("liedtext"); expect([useListen.getState().id, usePlayer.getState().state]).toEqual([null, "stopped"])
  })
  it("Übernehmen speichert eine neue Version, meldet sofort und lässt Song und Verlauf, wie sie sind", async () => {
    const vorher = st().song
    expect(await acceptProposal("liedtext")).toBe(true); await ruhe()
    expect([text.version, text.text, entwurf().text, entwurf().version, entwurf().replacing, server.lyrics, steht("liedtext")]).toEqual([2, "Neu\nZwei", "Neu\nZwei", 2, false, "accepted", "accepted"])
    expect([st().song === vorher, st().past, ablage.size]).toEqual([true, [], 0])
  })
  it("Getipptes wird vorher als eigene Version gesichert", async () => {
    editLyrics("s", "Getippt"); expect(await acceptProposal("liedtext")).toBe(true); expect([text.version, entwurf().text]).toEqual([3, "Neu\nZwei"])
  })
  it("war jemand schneller, bleibt sein Text, der Vorschlag bleibt offen und ein zweiter Klick geht", async () => {
    Object.assign(text, { version: 5, text: "Fremd" })
    expect([await acceptProposal("liedtext"), text.text, entwurf().text, entwurf().conflict, useEditNotice.getState().hint, server.lyrics]).toEqual([false, "Fremd", "Fremd", null, "proposal_lyrics_changed", "open"])
    expect([await acceptProposal("liedtext"), text.version]).toEqual([true, 6])
  })
  it("lässt sich das Getippte nicht speichern, geht nichts verloren", async () => {
    editLyrics("s", "Getippt"); text.fail = 500
    expect([await acceptProposal("liedtext"), entwurf().text, useEditNotice.getState().hint, server.lyrics]).toEqual([false, "Getippt", "proposal_lyrics_unsaved", "open"])
  })
  it("antwortet der Server nicht, gilt nichts als übernommen", async () => {
    text.fail = 500; expect([await acceptProposal("liedtext"), entwurf().text, entwurf().saving, entwurf().replacing, server.lyrics]).toEqual([false, "Alt", false, false, "open"])
    expect((useEditNotice.getState().error as Error).message).toBe("kaputt")
  })
  it("geht nur die Antwort verloren, steht der neue Text danach im Feld, und noch einmal übernehmen meldet ihn", async () => {
    text.lost = true; expect(await acceptProposal("liedtext")).toBe(false); await ruhe()
    expect([entwurf().text, entwurf().version, server.lyrics]).toEqual(["Neu\nZwei", 2, "open"])
    text.lost = false; expect(await acceptProposal("liedtext")).toBe(true); await ruhe(); expect([text.version, server.lyrics]).toEqual([2, "accepted"])
  })
  it("wer währenddessen speichern will, wartet, und ein Songwechsel verschluckt die Meldung nicht", async () => {
    let los = () => {}; text.hold = new Promise((r) => { los = r })
    const nimmt = acceptProposal("liedtext"); await ruhe(); expect(entwurf().replacing).toBe(true); const zweites = saveLyrics("s")
    useStudio.setState({ song: lied("zwei") }); text.hold = null; los()
    expect([await nimmt, await zweites, text.version]).toEqual([true, true, 2]); await ruhe(); expect(server.lyrics).toBe("accepted")
  })
})

describe("Vorgeschlagener Mix", () => {
  const db = (song: Song | null = st().song) => song!.tracks[0].gain_db
  const dreh = (wert: number) => st().change("gain", (s) => ({ ...s, tracks: s.tracks.map((t) => ({ ...t, gain_db: wert })) }))
  beforeEach(async () => { server.states.mix = "open"; await loadProposals(); server.calls = []; player.sought = [] })
  it("Übernehmen ist ein Schritt, gemeldet nach dem Speichern, Rückgängig und Wiederholen melden mit", async () => {
    const vorher = st().song!; expect(openCount(useProposals.getState())).toBe(3)
    expect([await acceptProposal("mix"), db(), st().past.map((x) => x.label), server.states.mix]).toEqual([true, -6, ["mix_proposal"], "open"])
    await gespeichert(); expect(server.states.mix).toBe("accepted")
    st().undo(); expect([st().song!.tracks === vorher.tracks, steht("mix")]).toEqual([true, "open"]); await gespeichert(); expect(server.states.mix).toBe("open")
    st().redo(); expect([db(), steht("mix")]).toEqual([-6, "accepted"]); await gespeichert(); expect(server.states.mix).toBe("accepted")
    st().undo(); dreh(-2); await gespeichert(); expect([db(), server.states.mix]).toEqual([-2, "open"])
  })
  it("nach dem Neuladen zählt, was im Song steht, und Kaputtes gilt nicht", async () => {
    const vorher = st().song!; await acceptProposal("mix"); const danach = st().song!, liegt = new Map(ablage)
    const neu = async (song: Song) => { useStudio.setState({ song: null, past: [], future: [], status: "saved", rescued: [] }); useStudio.setState({ song }); await ruhe() }
    await neu(danach); expect([server.states.mix, ablage.size]).toEqual(["accepted", 0])
    server.states.mix = "open"; for (const [k, v] of liegt) ablage.set(k, v)
    await neu(vorher); expect([server.states.mix, ablage.size]).toEqual(["open", 0])
    const { hasMix } = await import("../../edit/mixProposal"); expect(["", "{}", "[]", "[[1]]", '[["track","weg","gain_db",0]]'].map((x) => hasMix(danach, x))).toEqual([false, false, false, false, false])
  })
  it("Anhören ändert nur den Klang und springt nicht, beim Drehen an seinem Regler endet es, sonst nicht", async () => {
    await acceptProposal("a"); usePlayer.setState({ state: "playing" }); const vorher = st().song; await listen("mix")          // Mit Noten: Ein leerer Song ist sofort zu Ende.
    expect([useListen.getState().id, db(player.layer!(vorher) as Song), st().song === vorher, player.sought]).toEqual(["mix", -6, true, []])
    st().change("title", (s) => ({ ...s, title: "Neu" })); expect(useListen.getState().id).toBe("mix")
    dreh(-3); expect([useListen.getState().id, player.layer, usePlayer.getState().state]).toEqual([null, null, "playing"])
  })
  it("ein gesicherter Stand und der Vorschlag klingen nie übereinander", async () => {
    const { hearSide, pickSide, storeMix, useMixes } = await import("../mixer/mixActions")
    storeMix("A"); const { id } = st().song!.mixes![0]; pickSide("b", id); hearSide("b"); expect(useMixes.getState().side).toBe("b")
    await listen("mix"); expect([useMixes.getState().side, useListen.getState().id]).toEqual(["a", "mix"]); hearSide("b"); expect(useListen.getState().id).toBe(null)
  })
  it("fehlt die Spur inzwischen, ändert Übernehmen nichts und sagt warum", async () => {
    st().change("x", (s) => ({ ...s, tracks: [] })); const vorher = st().song
    expect([await acceptProposal("mix"), st().song === vorher, server.states.mix]).toEqual([false, true, "open"]); expect((useEditNotice.getState().error as { code?: string }).code).toBe("proposal_channel")
  })
})
