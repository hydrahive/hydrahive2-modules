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

/** Lädt den Klang-Worklet und die eigenen Worklets in einen Kontext. Ohne HTTPS gibt es `audioWorklet` nicht. */
export async function addWorklet(ctx: BaseAudioContext): Promise<void> {
  if (!globalThis.isSecureContext) throw new EngineError("insecure_context")
  if (!ctx.audioWorklet) throw new EngineError("no_audio_worklet")
  try {
    await Promise.all([workletUrl, dynamicsUrl].map((url) => ctx.audioWorklet.addModule(url)))
  } catch (e) {
    throw new EngineError("library_unavailable", e)
  }
}
