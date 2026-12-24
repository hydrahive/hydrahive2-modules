// Oberfläche des Exports ohne React: gemerkte Wahl, Fortschritt, Größen und Fehler als Sätze.
import i18n from "@/i18n"
import { EngineError } from "../../engine/errors"
import type { MissingSource } from "../../engine/samples"
import type { ExportFile, Song } from "../../types"
import { failureText } from "../failure"
import { recall, remember } from "../memory"
import { ExportError, type ExportOptions, type ExportReport, type ExportStep } from "./job"

export type Choice = Pick<ExportOptions, "kind" | "format" | "bits" | "bitrate" | "sample_rate" | "loudness">
export const CHOICES = {
  kind: ["file", "package"], format: ["wav", "flac", "mp3"], bits: [16, 24], bitrate: [192, 256, 320], sample_rate: [44100, 48000], loudness: ["mixer", "target"],
} as const satisfies { [K in keyof Choice]: readonly Choice[K][] }
const START: Choice = { kind: "file", format: "wav", bits: 24, bitrate: 320, sample_rate: 48000, loudness: "mixer" }

/** Zuletzt Gewähltes. Was fehlt oder nicht passt, steht auf der Vorgabe. */
export function readChoice(text = recall("export")): Choice {
  let old: Partial<Record<keyof Choice, unknown>> | null = null
  try { old = JSON.parse(text || "{}") } catch { /* unlesbar, dann eben die Vorgaben */ }
  const known = (Object.keys(CHOICES) as (keyof Choice)[]).filter((k) => (CHOICES[k] as readonly unknown[]).includes(old?.[k]))
  return { ...START, ...Object.fromEntries(known.map((k) => [k, old![k]])) }
}
/** Im Paket gibt es kein MP3. Die Wahl für eine einzelne Datei bleibt trotzdem gemerkt. */
export const formatsOf = (kind: Choice["kind"]): readonly Choice["format"][] => (kind === "package" ? ["wav", "flac"] : CHOICES.format)
export const formatFor = ({ kind, format }: Pick<Choice, "kind" | "format">): Choice["format"] => (formatsOf(kind).includes(format) ? format : "wav")
export const keepChoice = (choice: Choice): void => remember("export", JSON.stringify(choice))

/** Schritte, die der Nutzer sieht, mit ihrem Anteil am ganzen Balken. Er soll nie zurückspringen. */
export type RunStep = Exclude<ExportStep, "done">
const SPANS: Record<Choice["kind"], Partial<Record<RunStep, readonly [from: number, to: number]>>> = {
  file: { check: [0, 0.05], render: [0.05, 0.6], adjust: [0.6, 0.7], upload: [0.7, 0.95], convert: [0.95, 1] },
  package: { check: [0, 0.03], render: [0.03, 0.25], adjust: [0.25, 0.3], upload: [0.3, 0.38], stems: [0.38, 0.9], convert: [0.9, 1] },
}
export const stepsOf = (kind: Choice["kind"]): RunStep[] => Object.keys(SPANS[kind]) as RunStep[]
export const isRunning = (step: ExportStep | null): step is RunStep => step !== null && step !== "done"
/** Anteil am ganzen Export in Prozent. 100 zeigt erst die fertige Datei. */
export function percent(step: ExportStep | null, share: number, kind: Choice["kind"] = "file"): number {
  if (!isRunning(step)) return step === "done" ? 100 : 0
  const [from, to] = SPANS[kind][step] ?? [0, 0]
  return Math.min(99, Math.round((from + (to - from) * share) * 100))
}

export const sizeText = (bytes: number, language: string): string => {
  const [value, unit] = bytes >= 1e9 ? [bytes / 1e9, "GB"] : [bytes / 1e6, "MB"]
  return `${value.toLocaleString(language, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} ${unit}`
}
/** „WAV, 24 Bit, 48 kHz“. Bei einem Paket steht im Eintrag nicht, ob WAV oder FLAC darin liegt: „Paket (ZIP), 24 Bit, 48 kHz“ */
export const kindText = ({ format, bits, bitrate, sample_rate }: Pick<ExportFile, "format" | "bits" | "bitrate" | "sample_rate">, language: string): string =>
  [format === "zip" ? i18n.t("tonstudio:export_kind_package", { lng: language }) : format.toUpperCase(), format === "mp3" ? `${bitrate} kbit/s` : `${bits} Bit`, `${(sample_rate / 1000).toLocaleString(language)} kHz`].join(", ")

/** So weit darf das Ergebnis neben dem Zielwert liegen, in LU */
const NEAR_LU = 0.5
export const isOff = ({ offBy }: ExportReport): boolean => offBy !== null && Math.abs(offBy) > NEAR_LU

/** Fehlende Dateien als „kick.wav (Beat, Bass)“ */
export const missingNames = (missing: readonly MissingSource[], song: Song | null): string[] => missing.map(({ source, trackIds }) => {
  const names = trackIds.flatMap((id) => song?.tracks.find((t) => t.id === id)?.name || [])
  return `${source.split("/").pop()}${names.length > 0 ? ` (${names.join(", ")})` : ""}`
})
export const isTooLarge = (e: unknown): boolean => e instanceof EngineError && e.code === "sample_too_large"
export const isMissing = (e: unknown): boolean => e instanceof ExportError && e.code === "missing"

/** Kennung eines Fehlers vom Server */
export const serverCode = (e: unknown): string | undefined => (e as { code?: string } | null)?.code
/** Angefangene Exporte, die einem neuen im Weg stehen */
export const openIds = (e: unknown): string[] => {
  const ids = serverCode(e) === "exports_open" ? (e as { params?: { export_ids?: unknown } }).params?.export_ids : null
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []
}
/** Fehler, die keinen eigenen Text im Dialog haben. Beim Hochladen kommt vom Server nur die Kennung an, nicht der Satz. */
export function exportErrorText(e: unknown, language: string, offline: string, server: string): string {
  const code = serverCode(e)
  const text = code && !(e instanceof EngineError) ? i18n.t(`errors:${code}`, { ...(e as { params?: object }).params, defaultValue: "", lng: language }) : ""
  if (text) return text
  return typeof (e as { status?: unknown } | null)?.status === "number" ? server : failureText(e, language, offline)
}
