// Mikrofon auflisten, öffnen, schließen. Geöffnet wird es nur nach einem Klick, nie von selbst. Gehört wird es in micInput.ts.
import { MicError, micErrorOf } from "./micErrors"

export interface MicSettings {
  /** Ohne Angabe das Standardgerät */
  deviceId?: string
  stereo: boolean
  /** Alle drei sind für Gespräche gemacht und verbiegen Musik. */
  echoCancellation: boolean
  noiseSuppression: boolean
  autoGainControl: boolean
}
export const MIC_DEFAULTS: MicSettings = { stereo: false, echoCancellation: false, noiseSuppression: false, autoGainControl: false }

export interface MicDevice {
  id: string
  /** Leer, solange der Zugriff nicht erlaubt ist */
  label: string
}

function devices(): MediaDevices {
  if (!globalThis.isSecureContext) throw new MicError("insecure_context")
  if (!navigator.mediaDevices?.getUserMedia) throw new MicError("unsupported")
  return navigator.mediaDevices
}

/** Öffnet nichts und fragt nichts. Vor der ersten Erlaubnis nennt der Browser höchstens ein Gerät ohne Namen. */
export async function listMicrophones(): Promise<MicDevice[]> {
  const all = await devices().enumerateDevices().catch((e: unknown) => { throw micErrorOf(e) })
  return all.filter((d) => d.kind === "audioinput" && d.deviceId !== "").map((d) => ({ id: d.deviceId, label: d.label }))
}

/** Meldet, wenn ein Gerät dazukommt oder wegfällt. Gibt die Abmeldung zurück. */
export function watchMicrophones(changed: () => void): () => void {
  const from = globalThis.isSecureContext ? navigator.mediaDevices : undefined
  from?.addEventListener("devicechange", changed)
  return () => from?.removeEventListener("devicechange", changed)
}

export function micConstraints({ deviceId, stereo, echoCancellation, noiseSuppression, autoGainControl }: MicSettings): MediaStreamConstraints {
  return {
    audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), channelCount: { ideal: stereo ? 2 : 1 }, echoCancellation, noiseSuppression, autoGainControl },
    video: false,
  }
}

/** Offenes Mikrofon. Solange es offen ist, zeigt der Browser das an. */
export class Microphone {
  readonly stream: MediaStream
  /** Kanäle der Aufnahme: 2 nur, wenn gewünscht und vom Gerät geliefert */
  readonly channels: 1 | 2
  /** Warum es von selbst zuging, sonst `null` */
  error: MicError | null = null
  closed = false
  private readonly track: MediaStreamTrack
  private readonly listeners = new Set<(error: MicError | null) => void>()

  constructor(stream: MediaStream, stereo: boolean) {
    this.stream = stream
    this.track = stream.getAudioTracks()[0]
    this.channels = stereo && (this.track.getSettings().channelCount ?? 2) >= 2 ? 2 : 1
    // Kommt nur, wenn der Browser die Spur beendet, nicht beim eigenen `stop`
    this.track.addEventListener("ended", this.lost)
  }

  /** Was das Gerät wirklich tut. Manche Browser übergehen einzelne Wünsche. */
  get settings(): MediaTrackSettings {
    return this.track.getSettings()
  }

  /** Gemeldete Latenz der Eingabe in Sekunden. Steht nicht in jeder Typbeschreibung und fehlt in manchen Browsern. */
  get latency(): number | undefined {
    return (this.track.getSettings() as { latency?: number }).latency
  }

  /** Ruft einmal, wenn es zugeht: mit Fehler von selbst, mit `null` durch `close`. Gibt die Abmeldung zurück. */
  onClose(listener: (error: MicError | null) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Beendet alle Spuren, damit die Anzeige des Browsers ausgeht. */
  close(): void {
    this.end(null)
  }

  private readonly lost = () => this.end(new MicError("unplugged"))

  private end(error: MicError | null): void {
    if (this.closed) return
    this.closed = true
    this.error = error
    this.track.removeEventListener("ended", this.lost)
    for (const track of this.stream.getTracks()) track.stop()
    for (const listener of [...this.listeners]) listener(error)
    this.listeners.clear()
  }
}

/**
 * Direkt aus einem Klick oder Tastendruck aufrufen, vor jedem anderen Warten. Fragt beim ersten Mal nach der Erlaubnis.
 * `signal`: Wer nicht mehr wartet, bricht ab. Kommt die Erlaubnis erst danach, geht das Mikrofon sofort wieder zu.
 */
export async function openMicrophone(settings: MicSettings = MIC_DEFAULTS, signal?: AbortSignal): Promise<Microphone> {
  const from = devices()
  if (navigator.userActivation?.isActive === false) throw new MicError("needs_click")
  if (signal?.aborted) throw new MicError("aborted")
  const stream = await from.getUserMedia(micConstraints(settings)).catch((e: unknown) => { throw micErrorOf(e) })
  const mic = new Microphone(stream, settings.stereo)
  if (signal?.aborted) {
    mic.close()
    throw new MicError("aborted")
  }
  return mic
}
