// Was an den Zeilen über ihre eigenen Samples steht
import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { padOf } from "../../edit/pads"
import { displayName } from "../../libraryView"
import type { MidiTrack } from "../../types"
import { useStudio } from "../store"
import { findSample, useSamples } from "./sampleStore"

export interface RowSample {
  /** Name des eigenen Samples, ohne Sample `undefined` */
  sample: string | undefined
  /** Die Datei dazu gibt es nicht mehr. */
  lost: boolean
}

/** Holt die Bibliothek, sobald die Spur eigene Samples hat: Daher kommen deren Namen. */
export function useRowSamples(track: MidiTrack): (pitch: number) => RowSample {
  const { t } = useTranslation("tonstudio")
  const projectId = useStudio((s) => s.projectId)
  const items = useSamples((s) => (s.projectId === projectId ? s.items : null))
  const needed = track.pads !== undefined
  useEffect(() => { if (needed) void useSamples.getState().load(projectId) }, [needed, projectId])
  return (pitch) => {
    const pad = padOf(track, pitch)
    const item = pad && findSample(items, pad.source_rel)
    return { sample: pad && (item ? displayName(item, (date) => t("song_from", { date })) : t("sample")), lost: pad !== undefined && items !== null && !item }
  }
}
