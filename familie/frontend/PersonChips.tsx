import { Check } from "lucide-react"
import type { Person } from "./types"

interface Props {
  persons: Person[]
  selected: number[]
  onChange: (ids: number[]) => void
  /** Als Filter genutzt: Einzelwahl statt Mehrfachwahl. */
  single?: boolean
}

/** Personen als Farbchips zum Antippen. */
export function PersonChips({ persons, selected, onChange, single = false }: Props) {
  const toggle = (id: number) => {
    if (single) return onChange(selected[0] === id ? [] : [id])
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {persons.map((p) => {
        const on = selected.includes(p.id)
        return (
          <button
            key={p.id} type="button" aria-pressed={on} onClick={() => toggle(p.id)}
            className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold text-[#e8eef8] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#69d7ff]/45"
            style={{
              borderColor: on ? p.color : "rgb(var(--hh-s-rand, 43 56 82))",
              backgroundColor: on ? `color-mix(in srgb, ${p.color} 28%, #0e1420)` : "transparent",
            }}
          >
            <span className="grid h-3.5 w-3.5 place-items-center rounded-full" style={{ backgroundColor: p.color }}>
              {on && <Check size={10} strokeWidth={4} className="text-[#07121c]" />}
            </span>
            {p.name}
          </button>
        )
      })}
    </div>
  )
}
