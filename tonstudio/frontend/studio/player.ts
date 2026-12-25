// Wiedergabe des offenen Songs. AudioContext, Motor und Transport entstehen beim ersten Play, vorher lädt nichts. Der
// Spieler folgt dem Song aus `useStudio`. Die Position steht bewusst nicht im Zustand: Wer sie zeigt, fragt je Bild
// `position()` und zeichnet selbst, sonst liefe React 60-mal je Sekunde.
import { create } from "zustand"
import type { ClickSettings } from "../engine/click"
import { createEngine } from "../engine/engine"
import { loadSoundfont } from "../engine/soundfont"
import type { FrozenSound } from "../engine/freeze"
import type { Loop, Timeline } from "../engine/timeline"
import { Transport, type TransportState } from "../engine/transport"
import type { LoadBank, StudioEngine } from "../engine/types"
import { tonstudioApi } from "../api"
import type { Song, Soundfont } from "../types"
import type { Places } from "../edit/arrangement"
import { playEnd } from "./facts"
import { audioTime } from "./midi/clock"
import { MidiOut } from "./midi/out"
import { samplesFor } from "./samples"
import { BUILTIN, useSounds } from "./soundStore"
import { useStudio } from "./store"

interface PlayerState {
  state: TransportState
  loop: Loop | null
  /** Motor und Klänge des Songs sind geladen, Play beginnt sofort */
  ready: boolean
  /** Play ist gedrückt, die Klänge laden noch */
  loading: boolean
  /** Letzter Fehler, Text über `failureText`. Bei einer fehlenden Klangbank läuft die Wiedergabe mit Ersatzklang weiter. */
  error: unknown
  click: ClickSettings
  /** Zählt Sprünge: Wer die Position im Stillstand zeigt, zeichnet dann neu. */
  jumps: number
}

export const usePlayer = create<PlayerState>()(() => ({
  state: "stopped", loop: null, ready: false, loading: false, error: null,
  click: { on: false, gainDb: 0, countInBars: 0 }, jumps: 0,
}))
const set = usePlayer.setState

/** Jeder Sprung stellt alle Kanäle neu ein. Viele auf einmal (Ziehen, gehaltene Taste) brächten die Ausgabe ins Stocken. */
const SEEK_GAP_MS = 150

interface Session {
  ctx: AudioContext
  projectId: string
  engine: StudioEngine | null
  transport: Transport | null
  opened: Promise<void>
}

let session: Session | null = null
/** Position, solange es keinen Transport gibt. Wie `target` und im Transport zählt sie in dem, was klingt, siehe `places`. */
let rest = 0
/** Zählt Play und Stopp: Ein Start, der noch lädt, darf nach einem Stopp nicht mehr losspielen. */
let turn = 0

/** Ziel eines Sprungs, der noch auf den Abstand zum vorigen wartet */
let target: number | null = null
let seekTimer: ReturnType<typeof setTimeout> | undefined

/** Klingt der Song in anderer Reihenfolge, als er dasteht (vorgeschlagener Ablauf)? Alle Stellen nach außen gelten trotzdem im Song. */
let places: Places | null = null
const shown = (tick: number): number => (places ? places.shown(tick) : tick)

/** Stelle in dem, was gerade klingt. Anders als `position` nur, solange ein vorgeschlagener Ablauf zu hören ist. */
export const soundingTick = (): number => target ?? session?.transport?.position() ?? rest
/** Tick mit Nachkommastellen */
export const position = (): number => shown(soundingTick())

/** Spitzenpegel einer Spur, 0 solange es keinen Motor gibt */
export const level = (trackId: string): number => session?.transport?.level(trackId) ?? session?.engine?.level(trackId) ?? 0

/** Spitzenpegel einer Gruppe, ohne Angabe der Summe */
export const busLevel = (group?: string): number => session?.engine?.busLevel(group) ?? 0

/** Im Lauf geht es an der neuen Stelle weiter, im Stillstand beginnt dort das nächste Play. Schnell hintereinander zählt der letzte. */
export const seek = (tick: number): void => seekSounding(places ? places.heard(Math.max(0, tick), soundingTick()) : tick)

/** Wie `seek`, mit einer Stelle wie von `soundingTick` */
export function seekSounding(tick: number): void {
  const { song } = useStudio.getState()
  if (!song) return
  // Das Launchpad spielt hinter dem Songende weiter, dort darf man auch springen.
  target = Math.min(Math.max(0, tick), openFor.has("pads") ? Infinity : lastTick(song))
  if (usePlayer.getState().state === "stopped" || seekTimer === undefined) jump()
  set({ jumps: usePlayer.getState().jumps + 1 })
}

/** Live-Umschalten (live.ts) ändert nur, was der Transport bekommt, nie den Song in `useStudio`. */
export interface LiveHook {
  /** Der Song, wie er klingen soll */
  song(song: Song | null): Song | null
  /** Die Wiedergabe geht gleich an dieser Stelle weiter. `true`: Der Song klingt danach anders. */
  moved(tick: number): boolean
}
let live: LiveHook | null = null
export const attachLive = (hook: LiveHook): void => { live = hook }

/** Aufnahme (record/): hört mit, wie die Zeit im Song läuft. */
export interface PlayerWatch {
  /** Nach jedem Planen, `null`: Es läuft nichts mehr. `now` ist die Uhr des AudioContext. */
  planned(line: Timeline | null, now: number): void
  /** Gleich ist der AudioContext weg, und mit ihm seine Uhr. */
  closing(): void
}
const watches: PlayerWatch[] = []
/** Gemeldet wird in der Reihenfolge der Anmeldung, das Ende umgekehrt: Wer auf einem anderen aufbaut, braucht ihn dann noch. */
export const attachWatch = (next: PlayerWatch): void => { watches.push(next) }

/** Was die Aufnahme schon im Song hätte: Es klingt mit, steht aber noch nicht in `useStudio`. Danach `resend` aufrufen. */
let overlay: ((song: Song) => Song) | null = null
export const setOverlay = (next: typeof overlay): void => { overlay = next }
/** Anderer Mix zum Anhören (mixer/mixActions.ts). Der Song in `useStudio` bleibt, wie er ist. Danach `resend` aufrufen. */
let otherMix: ((song: Song) => Song) | null = null
export const setOtherMix = (next: typeof otherMix): void => { otherMix = next }
/** Vorschlag eines Agenten zum Anhören (proposals/listen.ts). Er liegt über dem Mix, damit ihn kein Stand stumm schaltet. Danach `resend` aufrufen. */
let suggestion: ((song: Song) => Song) | null = null
/**
 * `order`: Er stellt den Song um, der Loop ruht so lange. `to`: Dort geht es weiter, eine Stelle wie von `soundingTick`. Ohne Angabe
 * bleibt sie, bei einem Wechsel der Reihenfolge dort, wo dieselbe Musik steht.
 */
export function setSuggestion(next: typeof suggestion, order: Places | null = null, to?: number): void {
  const at = position()
  suggestion = next
  if (places === order && to === undefined) return
  // Bis zum Sprung steht der Transport noch an der alten Stelle. Liegt sie hinter dem neuen Ende, hielte er an.
  session?.transport?.setOpenEnd(true)
  places = order
  resend()
  session?.transport?.setLoop(heardLoop())
  // Ein Sprung, der noch wartet, gälte dem Stand davor.
  clearTimeout(seekTimer)
  seekTimer = undefined
  if (to === undefined) seek(at)
  else seekSounding(to)
  session?.transport?.setOpenEnd(openEnd)
}
let endSuggestion: (() => void) | null = null
export const attachSuggestion = (end: () => void): void => { endSuggestion = end }
/**
 * Beendet das Anhören eines Vorschlags, die Wiedergabe läuft im Song weiter. Aufnahme und Live rufen das auf, bevor sie Stelle und Uhr
 * lesen: Danach läuft eine andere Zeitachse. Wer über das Songende hinaus spielt, ruft vorher `setOpenEnd` auf: Ein Vorschlag kann
 * dahinter stehen, dort hielte die Wiedergabe sonst an.
 */
export const dropSuggestion = (): void => endSuggestion?.()
/** Ein Bereich des Songs liegt in einem anderen Ablauf nicht mehr am Stück. */
const heardLoop = (): Loop | null => (places ? null : usePlayer.getState().loop)
/** Letzte Stelle der Wiedergabe: Ein Vorschlag darf hinter dem Songende stehen. */
const lastTick = (song: Song): number => playEnd(suggestion ? suggestion(song) : song)
/** Live-Umschalten baut auf dem auf, was die Aufnahme dazulegt, und auf dem Mix, der gerade zu hören ist. */
function heardSong(song: Song | null): Song | null {
  const taken = song && overlay ? overlay(song) : song
  const mixed = taken && otherMix ? otherMix(taken) : taken
  const all = mixed && suggestion ? suggestion(mixed) : mixed
  return live ? live.song(all) : all
}

const openFor = new Set<"record" | "pads">()
let openEnd = false
/** Die Wiedergabe läuft über das Songende hinaus weiter, solange es Aufnahme oder Launchpad brauchen. */
export function setOpenEnd(open: boolean, by: "record" | "pads" = "record"): void {
  if (open) openFor.add(by)
  else openFor.delete(by)
  openEnd = openFor.size > 0
  session?.transport?.setOpenEnd(openEnd)
}

/** Gibt dem Transport den offenen Song neu, nachdem sich an Live oder Aufnahme etwas geändert hat. */
export function resend(): void {
  const { song } = useStudio.getState()
  try {
    const heard = heardSong(song)
    if (heard) session?.transport?.setSong(heard)
  } catch (error) {
    fail(error)
  }
}
/** Stelle, die gerade klingt. Anders als `position` ohne einen Sprung, der noch wartet. */
export const playedPosition = (): number => shown(session?.transport?.position() ?? rest)

/** Führt den wartenden Sprung aus. Der nächste wartet danach, solange etwas läuft. */
function jump(): void {
  clearTimeout(seekTimer)
  seekTimer = undefined
  if (target === null) return
  rest = target
  target = null
  if (live?.moved(rest)) resend()
  session?.transport?.seek(rest)
  if (usePlayer.getState().state !== "stopped") seekTimer = setTimeout(jump, SEEK_GAP_MS)
}

export function setLoop(loop: Loop | null): void {
  set({ loop })
  session?.transport?.setLoop(heardLoop())
}

let frozen: readonly FrozenSound[] = []
/** Klänge eingefrorener Spuren, siehe frozen.ts */
export function setFrozen(sounds: readonly FrozenSound[]): void {
  frozen = sounds
  session?.transport?.setFrozen(sounds)
}

let listenDb = 0
/** Pegel in dB nur zum Anhören, für den Vergleich von Fassungen (produce/compareStore.ts). Im Song steht davon nichts. */
export function setListenGain(db: number): void {
  listenDb = db
  session?.engine?.listenGain(db)
}

let rate = 0
/** Abtastrate der Ausgabe. 0, solange noch niemand auf die Seite geklickt hat: Vorher warnt der Browser nur. */
export function sampleRate(): number {
  if (session) rate = session.ctx.sampleRate
  if (rate === 0 && navigator.userActivation?.hasBeenActive !== false) {
    const probe = new AudioContext()
    rate = probe.sampleRate
    probe.close().catch(() => undefined)
  }
  return rate
}

export function setClick(settings: Partial<ClickSettings>): void {
  const click = { ...usePlayer.getState().click, ...settings }
  set({ click })
  session?.transport?.setClick(click)
}

/** Muss direkt aus einem Klick oder Tastendruck kommen, sonst sperrt der Browser den Ton. */
export async function play(): Promise<void> {
  const { song, projectId } = useStudio.getState()
  if (!song) return
  const mine = ++turn
  set({ loading: true, error: null })
  try {
    const s = session ??= open(projectId)
    // Schon hier: Nach dem Laden zählt der Klick mancher Browser nicht mehr
    s.ctx.resume().catch(() => undefined)
    await s.opened
    if (mine !== turn) return
    // Live reicht über das Songende hinaus. Der Song beginnt dort trotzdem von vorn, wie sonst auch.
    if (live && !openEnd && usePlayer.getState().state === "stopped" && soundingTick() >= lastTick(useStudio.getState().song ?? song)) seek(0)
    await s.transport!.play()
    if (mine === turn) set({ ready: true, loading: false })
  } catch (error) {
    if (mine === turn) fail(error)
  }
}

/** Sofort still, die Position bleibt stehen. Bricht auch einen Start ab, der noch lädt. */
export function stop(): void {
  turn++
  session?.transport?.stop()
  set({ loading: false })
  jump()          // ein wartender Sprung gilt noch
}

export function toggle(): void {
  const { state, loading } = usePlayer.getState()
  if (loading || state !== "stopped") stop()
  else void play()
}

export interface StudioAudio {
  ctx: AudioContext
  engine: StudioEngine
  transport: Transport
}
/** `null`, solange der Motor noch nicht geladen ist */
export const audio = (): StudioAudio | null => (session?.engine && session.transport ? { ctx: session.ctx, engine: session.engine, transport: session.transport } : null)

/** Lädt Motor und Klänge, ohne etwas zu spielen. Direkt aus einem Klick oder Tastendruck aufrufen. `null`: ging nicht */
export async function loadAudio(): Promise<StudioAudio | null> {
  if (!useStudio.getState().song) return null
  const s = session ??= open(useStudio.getState().projectId)
  s.ctx.resume().catch(() => undefined)
  try {
    await s.opened
    await s.transport?.loaded()
  } catch (error) {
    set({ error })
    return null
  }
  return session === s ? audio() : null
}

/** Uhr der Seite (`event.timeStamp`) → was gerade zu hören war, auf der Uhr des AudioContext. 0, solange es ihn nicht gibt. */
export const heardAt = (stamp = performance.now()): number => (session ? audioTime(session.ctx, stamp) : 0)

/** So lange klingt ein vorgehörter Ton */
const AUDITION_S = 0.3
/** Zählt vorgehörte Töne: Beim ersten Mal laden die Klänge noch, danach erklingt nur der letzte. */
let heard = 0

/**
 * Lässt einen Ton oder Akkord mit Klang und Reglern der Spur hören, auch während der Wiedergabe. Wie `play` direkt aus einem Klick
 * oder Tastendruck aufrufen. `mix`: Eigene Samples auf anderen Tönen klingen weiter.
 */
export async function audition(trackId: string, pitches: number | readonly number[], velocity: number, mix = false): Promise<void> {
  const { song, projectId } = useStudio.getState()
  if (!song) return
  const mine = ++heard
  const s = session ??= open(projectId)
  s.ctx.resume().catch(() => undefined)
  try {
    await s.opened
    await s.transport?.loaded()
  } catch (error) {
    if (mine === heard) set({ error })
    return
  }
  const track = useStudio.getState().song?.tracks.find((t) => t.id === trackId)
  if (mine !== heard || session !== s || !s.engine || track?.kind !== "midi") return
  const now = s.ctx.currentTime
  const loud = Math.min(127, Math.max(1, velocity + track.velocity_offset))
  const all = typeof pitches === "number" ? [pitches] : pitches
  // Töne mit eigenem Sample spielt der Transport, für die übrigen klingt die Klangbank.
  for (const pitch of s.transport?.audition(trackId, all, loud, mix) ?? all) {
    const key = pitch + track.transpose
    if (key < 0 || key > 127) continue
    s.engine.noteOff(trackId, key, now)
    s.engine.noteOn(trackId, key, loud, now + 0.005)
    s.engine.noteOff(trackId, key, now + AUDITION_S)
  }
}

/** Alle Töne aus, auch hängende */
export function panic(): void {
  stop()
  session?.transport?.panic()
}

/** Still und alles freigeben. Die Position bleibt für das nächste Play gemerkt. */
export function close(): void {
  rest = soundingTick()
  target = null
  clearTimeout(seekTimer)
  seekTimer = undefined
  turn++
  release()
  set({ state: "stopped", ready: false, loading: false })
}

/** Gibt Motor und AudioContext frei. Lässt `turn` stehen, damit ein wartendes Play seinen Fehler noch melden kann. */
function release(): void {
  if (session) for (const watch of [...watches].reverse()) watch.closing()
  const s = session
  session = null
  if (!s) return
  s.transport?.dispose()
  void (s.engine?.dispose() ?? Promise.resolve()).catch(() => undefined).then(() => s.ctx.close()).catch(() => undefined)
}

function fail(error: unknown): void {
  close()
  set({ error })
}

function open(projectId: string): Session {
  const ctx = new AudioContext()
  const s: Session = { ctx, projectId, engine: null, transport: null, opened: Promise.resolve() }
  s.opened = createEngine(ctx, bankLoader(projectId)).then((engine) => {
    // Während des Ladens geschlossen: `close` kannte den Motor noch nicht
    if (session !== s) return engine.dispose()
    s.engine = engine
    if (listenDb !== 0) engine.listenGain(listenDb)
    const transport = s.transport = new Transport(ctx, engine, ctx.destination, samplesFor(projectId, ctx.sampleRate), new MidiOut(ctx))
    transport.subscribe((e) => {
      if (session !== s) return
      if (e.type === "state") set({ state: e.state })
      if (e.type === "error") set({ error: e.error })
    })
    const { click } = usePlayer.getState()
    const now = useStudio.getState().song!
    // Ein umgestellter Song sagt nicht, wo im echten etwas gespielt wurde: Für die Aufnahme läuft dann nichts. Seine Zeitachse gilt noch
    // einen Moment, wenn er schon wieder weg ist.
    let foreign: Timeline | null = null
    transport.trace = (line) => {
      if (session !== s) return
      if (places) foreign = line
      const own = line === foreign ? null : line
      for (const watch of watches) watch.planned(own, ctx.currentTime)
    }
    transport.setSong(heardSong(now) ?? now)
    transport.setOpenEnd(openEnd)
    transport.setFrozen(frozen)
    transport.setLoop(heardLoop())
    transport.setClick(click)
    transport.seek(rest)
  })
  // Auch wenn nach einem Stopp niemand mehr wartet: Sonst träfe das nächste Play auf den gescheiterten Motor
  s.opened.catch(() => {
    if (session !== s) return
    rest = soundingTick()
    release()
  })
  return s
}

/**
 * Klangbänke eines Projekts. Rechnet ein Export noch für das vorige Projekt, fragt er selbst nach: Stellte er die gemeinsame Liste
 * zurück, wirkten Hochladen und Löschen im Klang-Dialog auf das falsche Projekt.
 */
async function banksOf(projectId: string): Promise<Soundfont[]> {
  const shared = () => { const { projectId: now, banks } = useSounds.getState(); return now === projectId ? banks : null }
  if (!shared() && useStudio.getState().projectId === projectId) await useSounds.getState().load(projectId)
  return shared() ?? tonstudioApi.soundfonts(projectId)
}

/** Eigene Klangbänke brauchen ihre Prüfsumme aus der Liste des Projekts. Fehlt die Bank dort, meldet es das Laden. */
export function bankLoader(projectId: string): LoadBank {
  return async (id) => {
    if (id === BUILTIN) return loadSoundfont(id)
    const bank = (await banksOf(projectId)).find((b) => b.id === id)
    return loadSoundfont(id, bank && { projectId, sha256: bank.sha256 })
  }
}

const fonts = (song: Song) => song.tracks.map((t) => (t.kind === "midi" ? t.instrument.soundfont : "")).join()

function follow(song: Song | null, before: Song | null, projectId: string): void {
  if (song?.id !== before?.id) {
    target = null
    suggestion = places = null          // gehören zum alten Song
    stop()
    if (!song || session?.projectId !== projectId) close()
    rest = 0
    set({ loop: null, error: null, ready: false, jumps: usePlayer.getState().jumps + 1 })
  } else if (song && before && fonts(song) !== fonts(before)) {
    set({ error: null })          // fehlt noch eine Klangbank, meldet der Motor sie gleich wieder
  }
  resend()
}

useStudio.subscribe((now, before) => {
  if (now.song !== before.song) follow(now.song, before.song, now.projectId)
})
