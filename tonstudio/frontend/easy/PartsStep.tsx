import { Play } from "lucide-react"
import { Fragment, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { editSong } from "../studio/blockActions"
import { trackColor } from "../studio/facts"
import { play, position, seek, usePlayer } from "../studio/player"
import type { Section, Song } from "../types"
import { BUTTON, SOFT } from "./look"
import { cellOf, columnAt, columnsOf, rowsOf, toggleCell } from "./parts"

/** Teil, der gerade klingt. Fragt je Bild nach und zeichnet nur, wenn er wechselt. */
function useHeard(columns: readonly Section[]): string | null {
  const playing = usePlayer((s) => s.state === "playing")
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    if (!playing) return setId(null)
    let frame = 0
    const look = () => { setId(columnAt(columns, position())); frame = requestAnimationFrame(look) }
    look()
    return () => cancelAnimationFrame(frame)
  }, [playing, columns])
  return id
}

/** Schritt 2: ein Feld je Instrument und Teil */
export function PartsStep({ song, onStudio }: { song: Song; onStudio: () => void }) {
  const { t } = useTranslation("tonstudio")
  const rows = rowsOf(song), columns = useMemo(() => columnsOf(song), [song.sections])      // eslint-disable-line react-hooks/exhaustive-deps
  const heard = useHeard(columns)
  if (rows.length === 0 || columns.length === 0) {
    return <div className="flex flex-col items-start gap-4"><p className={`text-lg ${SOFT}`}>{t("easy_no_parts")}</p><button type="button" className={BUTTON} onClick={onStudio}>{t("easy_to_studio")}</button></div>
  }
  const nameOf = (s: Section) => s.name || t(`easy_part_${s.kind}`)
  const from = (s: Section) => { seek(s.tick_start); if (usePlayer.getState().state === "stopped") void play() }
  return (
    <div className="overflow-x-auto pb-2">
      <div className="grid gap-2" style={{ gridTemplateColumns: `minmax(8.5rem, 10rem) repeat(${columns.length}, minmax(6.5rem, 1fr))` }}>
        <span />
        {columns.map((s) => (
          <button
            key={s.id} type="button" data-part={s.id} data-heard={heard === s.id} aria-label={t("easy_part_play", { name: nameOf(s) })} title={t("easy_part_play", { name: nameOf(s) })} onClick={() => from(s)}
            className={`flex items-center justify-center gap-2 rounded-xl px-2 py-2.5 text-lg font-bold outline-none focus-visible:ring-2 focus-visible:ring-white ${heard === s.id ? "bg-white text-[#08111c]" : "text-[#e8eef8] hover:bg-[rgb(var(--hh-s-hebung,43_56_82))]"}`}
          >
            <Play size={14} aria-hidden fill="currentColor" />{nameOf(s)}
          </button>
        ))}
        {rows.map((track) => {
          const color = trackColor(track, song.tracks.indexOf(track)), name = track.name || t("track_unnamed")
          return (
            <Fragment key={track.id}>
              <div className="flex min-w-0 items-center gap-2.5 text-lg text-[#e8eef8]">
                <span aria-hidden className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ background: color }} />
                <span className="min-w-0 break-words">{name}{(track.mute || song.groups?.some((g) => g.id === track.group && g.mute)) && <span className={`block text-sm ${SOFT}`}>{t("easy_muted")}</span>}{track.frozen && <span className={`block text-sm ${SOFT}`}>{t("easy_frozen")}</span>}</span>
              </div>
              {columns.map((s) => {
                const cell = cellOf(song, track, s), on = cell === "on"
                return (
                  <button
                    key={s.id} type="button" data-cell={`${track.id} ${s.id}`} aria-pressed={on} disabled={cell === "none" || track.frozen} aria-label={t("easy_cell", { track: name, part: nameOf(s) })}
                    onClick={() => editSong("easy_part", (x) => toggleCell(x, track.id, s.id))}
                    className={`min-h-16 rounded-xl border-2 text-lg outline-none focus-visible:ring-2 focus-visible:ring-white ${on ? "font-bold text-[#08111c]" : `border-dashed border-[rgb(var(--hh-s-rand,52_66_92))] ${SOFT} enabled:hover:border-white`}`}
                    style={on ? { background: color, borderColor: color } : undefined}
                  >
                    {on ? t("easy_plays") : cell === "off" ? t("easy_rests") : t("easy_nothing")}
                  </button>
                )
              })}
            </Fragment>
          )
        })}
      </div>
    </div>
  )
}
