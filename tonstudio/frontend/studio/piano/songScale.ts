// Tonleiter, die zur Tonart des Songs gehört. `null`: Der Song hat keine oder eine, die wir nicht kennen.
import { scaleOf, type Scale } from "../../edit/scales"
import type { Song } from "../../types"

export const songScale = (song: Song | null): Scale | null => (song ? scaleOf(song.key) : null)
