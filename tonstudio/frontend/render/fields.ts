// Felder eines Auftrags lesen. Passt eines nicht, nennt der Fehler nur die Stelle, nie den Inhalt.
import { RenderError } from "./renderError"

export type Loose = Record<string, unknown>
export function invalid(at: string): never {
  throw new RenderError("job_invalid", at)
}
export function object(v: unknown, at: string): Loose {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? v as Loose : invalid(at)
}
export const list = (v: unknown, at: string): unknown[] => (Array.isArray(v) ? v : invalid(at))
export const text = (v: unknown, at: string): string => (typeof v === "string" && v !== "" ? v : invalid(at))
export const whole = (v: unknown, at: string, min: number, max: number): number => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? v as number : invalid(at))
