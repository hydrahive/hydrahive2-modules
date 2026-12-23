// Zwischenablage für Blöcke. Sie gilt in allen Songs dieses Studios, bis die Seite neu lädt. Die Zwischenablage des
// Systems bleibt unberührt.
import { useAuthStore } from "@/features/auth/useAuthStore"
import type { Clipping } from "../edit/clipboard"
import { useStudio } from "./store"

const currentUser = () => useAuthStore.getState().username
let held: { clip: Clipping; owner: string | null; projectId: string } | null = null

export const putClip = (clip: Clipping): void => { held = { clip, owner: currentUser(), projectId: useStudio.getState().projectId } }
/** Nach einem Benutzerwechsel im selben Fenster ist sie leer. */
export const getClip = (): Clipping | null => (held && held.owner === currentUser() ? held.clip : null)
/** Kommt der Inhalt aus dem offenen Projekt? Nur dann gibt es seine eigenen Klangbänke sicher. */
export const isClipFromHere = (): boolean => held?.projectId === useStudio.getState().projectId
