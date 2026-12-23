// Klangbank laden: einmal vom Server, danach aus dem Browser-Speicher (Cache-API).
// Schlüssel ist die SHA-256, eine neue Klangbank wird also nie mit einer alten verwechselt.
import { useAuthStore } from "@/features/auth/useAuthStore"
import { EngineError } from "./errors"

const SHA256: Record<string, string> = {
  builtin: "8a3141fa94f096648795266261b277bfaedb1f9427ca3fc3549badff179639d1",
}
const CACHE = "tonstudio-soundfonts"
const keyPrefix = (id: string) => `/tonstudio-soundfont/${id}/`

/** Laufende Anfragen, damit mehrere Synth-Instanzen die Datei nicht mehrfach holen. */
const pending = new Map<string, Promise<ArrayBuffer>>()

/** Liefert immer eine eigene Kopie: Der Worklet übernimmt den Puffer, danach ist er hier leer. */
export async function loadSoundfont(id: string): Promise<ArrayBuffer> {
  let p = pending.get(id)
  if (!p) {
    p = read(id).finally(() => pending.delete(id))
    pending.set(id, p)
  }
  return (await p).slice(0)
}

async function read(id: string): Promise<ArrayBuffer> {
  const sha = SHA256[id]
  if (!sha) throw new EngineError("soundfont_unavailable")
  const key = keyPrefix(id) + sha
  const cache = await openCache()
  const hit = await cache?.match(key).catch(() => undefined)
  if (hit) {
    const buf = await hit.arrayBuffer().catch(() => null)
    if (buf && isSoundfont(buf)) return buf
  }
  const buf = await download(id, sha)
  if (cache) await remember(cache, id, key, buf)
  return buf
}

async function download(id: string, sha: string): Promise<ArrayBuffer> {
  try {
    const token = useAuthStore.getState().token
    const res = await fetch(`/api/modules/tonstudio/soundfonts/${encodeURIComponent(id)}?v=${sha}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buf = await res.arrayBuffer()
    if (!isSoundfont(buf)) throw new Error("keine SoundFont-Datei")
    return buf
  } catch (e) {
    throw new EngineError("soundfont_unavailable", e)
  }
}

/** RIFF-Kopf mit Kennung „sfbk“ und passender Länge (abgebrochene Übertragung fällt so auf). */
function isSoundfont(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 12) return false
  const v = new DataView(buf)
  return v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x7366626b && v.getUint32(4, true) + 8 <= buf.byteLength
}

/** Privates Fenster oder gesperrter Speicher: ohne Cache weiter, nur eben jedes Mal vom Server. */
async function openCache(): Promise<Cache | null> {
  try {
    return typeof caches === "undefined" ? null : await caches.open(CACHE)
  } catch {
    return null
  }
}

async function remember(cache: Cache, id: string, key: string, buf: ArrayBuffer): Promise<void> {
  try {
    for (const old of await cache.keys()) {
      if (new URL(old.url).pathname.startsWith(keyPrefix(id))) await cache.delete(old)
    }
    await cache.put(key, new Response(buf.slice(0)))
  } catch {
    // Speicher voll: Die Klänge sind trotzdem geladen.
  }
}
