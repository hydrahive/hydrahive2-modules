import type { ReactNode } from "react"

/** Kleine, gemeinsame Bausteine der Studio-Seitenleisten (einheitlicher Look ohne eigene CSS-Datei). */

export function Section({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`space-y-2 border-b border-[rgb(var(--hh-s-rand,42_54_75))] px-3 py-3 last:border-b-0 ${className}`}>
      <h3 className="text-[11px] font-bold uppercase tracking-wide text-[#9aa7bc]">{title}</h3>
      {children}
    </section>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1 text-xs text-[#c9d3e3]">
      <span>{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-[#7f8ba0]">{hint}</span>}
    </label>
  )
}

export const inputCls =
  "w-full rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-tief,13_20_32))] px-2 py-1.5 text-sm text-[#e8eef8] aria-[invalid=true]:border-rose-400/70"

export function NumberInput({ value, onChange, min, max, step, unit, invalid, label }: {
  value: number; onChange: (v: number) => void; min: number; max: number; step: number; unit?: string
  invalid?: boolean; label: string
}) {
  return (
    <div className="flex items-center gap-2">
      <input type="number" value={Number.isFinite(value) ? value : ""} min={min} max={max} step={step} aria-label={label}
        aria-invalid={invalid || undefined} onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))}
        className={inputCls} />
      {unit && <span className="shrink-0 text-xs text-[#9aa7bc]">{unit}</span>}
    </div>
  )
}

export function Row({ k, v, tone }: { k: string; v: ReactNode; tone?: "ok" | "bad" | "warn" }) {
  const c = tone === "ok" ? "text-emerald-300" : tone === "bad" ? "text-rose-300" : tone === "warn" ? "text-amber-200" : "text-[#e8eef8]"
  const dot = tone === "ok" ? "bg-emerald-400" : tone === "bad" ? "bg-rose-400" : tone === "warn" ? "bg-amber-300" : ""
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <span className="text-[#9aa7bc]">{k}</span>
      <span className={`flex items-center gap-1.5 text-right ${c}`}>
        {dot && <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${dot}`} data-light={tone} />}
        {v}
      </span>
    </div>
  )
}

export function Note({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" | "bad" }) {
  const c = tone === "bad" ? "border-rose-400/30 bg-rose-500/10 text-rose-200"
    : tone === "warn" ? "border-amber-300/30 bg-amber-400/10 text-amber-100"
    : "border-sky-400/20 bg-sky-400/5 text-[#c9d3e3]"
  return <p className={`rounded-[4px] border px-2 py-1.5 text-xs ${c}`}>{children}</p>
}

export function ToolButton({ active, onClick, children, title, disabled }: {
  active?: boolean; onClick?: () => void; children: ReactNode; title?: string; disabled?: boolean
}) {
  return (
    <button type="button" onClick={onClick} title={title} disabled={disabled} aria-pressed={active}
      className={`w-full rounded-[4px] border px-2 py-1.5 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        active ? "border-[#69d7ff]/60 bg-[#163248] text-[#c8f2ff]" : "border-[rgb(var(--hh-s-rand,42_54_75))] text-[#e8eef8] hover:bg-white/5"}`}>
      {children}
    </button>
  )
}
