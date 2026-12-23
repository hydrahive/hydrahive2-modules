// Zwischenablage für Blöcke. Sie gilt in allen Songs dieses Studios, bis die Seite neu lädt. Die Zwischenablage des
// Systems bleibt unberührt.
import { useAuthStore } from "@/features/auth/useAuthStore"
import type { Clipping } from "../edit/clipboard"

const currentUser = () => useAuthStore.getState().username
let held: { clip: Clipping; owner: string | null } | null = null

export const putClip = (clip: Clipping): void => { held = { clip, owner: currentUser() } }
/** Nach einem Benutzerwechsel im selben Fenster ist sie leer. */
export const getClip = (): Clipping | null => (held && held.owner === currentUser() ? held.clip : null)
