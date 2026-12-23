// Zeilen eines Blocks und welche davon gewählt ist. Raster, Leiste und Fenster „Sample“ meinen damit immer dieselbe.
import { useMemo } from "react"
import type { Roll } from "../piano/roll"
import { rowsId, useBeatRows } from "./beatActions"
import { rowsOf } from "./beatModel"
import { useBeatLane } from "./laneStore"

const NO_ROWS: readonly number[] = []

export function useRowChoice(roll: Roll): { rows: number[]; chosen: number } {
  const extra = useBeatRows((s) => s.rows[rowsId(roll.part.pattern_id)]) ?? NO_ROWS
  const rows = useMemo(() => rowsOf(roll, extra), [roll, extra])
  const wanted = useBeatLane((s) => s.pitch)
  return { rows, chosen: wanted !== null && rows.includes(wanted) ? wanted : rows[0] }
}
