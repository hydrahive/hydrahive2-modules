import { useEffect, useState } from "react"

interface KeyboardLayout {
  getLayoutMap?: () => Promise<ReadonlyMap<string, string>>
}
const GERMAN: Record<string, string> = { KeyZ: "Y", KeyY: "Z", Semicolon: "Ö" }

/** Beschriftung ohne Auskunft des Browsers: Auf deutschen Tastaturen liegt das Y, wo sonst das Z ist. */
export const codeLabel = (code: string, german: boolean): string => (german && GERMAN[code]) || (code === "Semicolon" ? ";" : code.slice(-1))

/** Was auf den Tasten steht. Chrome und Edge wissen es, sonst gilt die Sprache der Oberfläche. */
export function useKeyLabels(german: boolean): (code: string) => string {
  const [map, setMap] = useState<ReadonlyMap<string, string> | null>(null)
  useEffect(() => {
    let gone = false
    const { keyboard } = navigator as Navigator & { keyboard?: KeyboardLayout }
    keyboard?.getLayoutMap?.().then((found) => { if (!gone) setMap(found) }).catch(() => undefined)
    return () => { gone = true }
  }, [])
  return (code) => map?.get(code)?.toUpperCase() ?? codeLabel(code, german)
}
