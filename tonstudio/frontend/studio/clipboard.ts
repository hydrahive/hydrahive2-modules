// Zwischenablage für Blöcke und Audio-Clips. Sie gilt in allen Songs dieses Studios, bis die Seite neu lädt. Die Zwischenablage des
// Systems bleibt unberührt.
import { useAuthStore } from "@/features/auth/useAuthStore"
import type { Clipping } from "../edit/clipboard"
import type { PastedClip } from "../edit/clips"
import { useStudio } from "./store"

export interface Held {
  /** Blöcke */
  clip: Clipping | null
  /** Audio-Clips */
  audio: readonly PastedClip[]
  /** Abstand zum gemeinsamen Anfang, wenn beides zusammen kopiert ist: Blöcke in Ticks, Clips in Sekunden */
  wait?: { ticks: number; seconds: number }
}
const currentUser = () => useAuthStore.getState().username
let held: (Held & { owner: string | null; projectId: string }) | null = null

export const putClip = (clip: Clipping | null, audio: readonly PastedClip[] = [], wait?: Held["wait"]): void => {
  held = { clip, audio, wait, owner: currentUser(), projectId: useStudio.getState().projectId }
}
/** Nach einem Benutzerwechsel im selben Fenster ist sie leer. */
const mine = () => (held && held.owner === currentUser() ? held : null)
export const getClip = (): Clipping | null => mine()?.clip ?? null
/** Audio-Clips zeigen auf Dateien des Projekts und lassen sich nur dort einfügen. */
export const getAudio = (): readonly PastedClip[] => (isClipFromHere() ? mine()?.audio ?? [] : [])
export const getWait = (): NonNullable<Held["wait"]> => mine()?.wait ?? { ticks: 0, seconds: 0 }
/** Kommt der Inhalt aus dem offenen Projekt? Nur dann gibt es seine eigenen Klangbänke sicher. */
export const isClipFromHere = (): boolean => held?.projectId === useStudio.getState().projectId
