// Zugang zur mitgelieferten Bibliothek. Nur per import(), damit sie nicht im Start-Bundle landet.
import { dynamicsUrl, workletUrl } from "../workletUrl"
import { EngineError } from "./errors"

export type SpessaLib = typeof import("../vendor/spessasynth/lib/index.js")
export type SpessaCore = typeof import("../vendor/spessasynth/core/index.js")

export async function loadLibrary(): Promise<{ lib: SpessaLib; core: SpessaCore }> {
  try {
    const [lib, core] = await Promise.all([
      import("../vendor/spessasynth/lib/index.js"),
      import("../vendor/spessasynth/core/index.js"),
    ])
    return { lib, core }
  } catch (e) {
    throw new EngineError("library_unavailable", e)
  }
}

/** Lädt Worklets in einen Kontext, ohne Angabe die des Klangmotors. Ohne HTTPS gibt es `audioWorklet` nicht. */
export async function addWorklet(ctx: BaseAudioContext, urls: readonly string[] = [workletUrl, dynamicsUrl]): Promise<void> {
  if (!globalThis.isSecureContext) throw new EngineError("insecure_context")
  if (!ctx.audioWorklet) throw new EngineError("no_audio_worklet")
  try {
    await Promise.all(urls.map((url) => ctx.audioWorklet.addModule(url)))
  } catch (e) {
    throw new EngineError("library_unavailable", e)
  }
}
