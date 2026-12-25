import { useTranslation } from "react-i18next"
import type { SongScore } from "../../score/songScore"
import type { SmoothGrid } from "../../score/smooth"
import type { Tonality } from "../../score/spelling"
import type { Song, Track } from "../../types"
import { PICK } from "../piano/ToolWindow"
import { chooseTrack } from "../trackChoice"
import { NoteTools } from "./NoteTools"
import { ScoreMenu } from "./ScoreMenu"
import { GRIDS, setLook, tonalityText, useScoreLook, ZOOMS } from "./scoreLook"

/** Mehr als sieben Vorzeichen gibt es nicht. */
const MOST = 7
const WHOLE = "all"
/** Neben den Werkzeugen ist nur auf breiten Bildschirmen Platz für die Wörter. Sonst nennt sie der Hinweis beim Zeigen. */
const WORD = "hidden min-[1760px]:inline"

interface Props {
  song: Song
  track: Track | undefined
  score: SongScore | null
  /** Für diesen Song gewählt, `null`: automatisch */
  tonality: Tonality | null
  onTonality: (text: string) => void
  /** Das Gezeigte neu geschrieben, zum Sichern und Drucken */
  fresh: () => SongScore | null
}

/** Auswahl, Glätten, Tonart und Größe. Nichts davon ändert den Song. */
export function ScoreTools({ song, track, score, tonality, onTonality, fresh }: Props) {
  const { t } = useTranslation("tonstudio")
  const { whole, grid, zoom } = useScoreLook()
  const names = { major: t("score_keys_major").split("|"), minor: t("score_keys_minor").split("|") }
  const nameOf = ({ fifths, minor }: Tonality) => t(minor ? "score_minor" : "score_major", { name: names[minor ? "minor" : "major"][fifths + MOST] })
  const fixed = score?.tonalityFrom === "song"
  const options = (minor: boolean) => names.major.map((_, i) => {
    const each = { fifths: i - MOST, minor }
    return <option key={i} value={tonalityText(each)}>{nameOf(each)}</option>
  })
  return (
    <div data-score-tools className="flex w-full min-w-0 flex-wrap items-center justify-end gap-x-1.5 gap-y-1 min-[1600px]:gap-x-3 text-xs text-[#9aa7bc]">
      <NoteTools score={score} />
      <label title={t("score_show")} className="flex min-w-0 items-center gap-1.5"><span className={WORD}>{t("score_show")}</span>
        <select
          aria-label={t("score_show")} value={whole ? WHOLE : track?.id ?? ""} className={`${PICK} max-w-32 min-[1600px]:max-w-36 min-[1760px]:max-w-52`}
          onChange={({ target }) => {
            setLook({ whole: target.value === WHOLE })
            if (target.value !== WHOLE) chooseTrack(target.value)
          }}
        >
          <option value={WHOLE}>{t("score_whole")}</option>
          {song.tracks.filter((x) => x.kind === "midi" || x === track).map((x) => <option key={x.id} value={x.id} disabled={x.kind !== "midi"}>{x.name || t("track_unnamed")}</option>)}
        </select>
      </label>
      <label title={`${t("score_smooth")}: ${t("score_smooth_hint")}`} className="flex items-center gap-1.5"><span className={WORD}>{t("score_smooth")}</span>
        <select aria-label={t("score_smooth")} value={grid ?? ""} onChange={({ target }) => setLook({ grid: target.value === "" ? null : target.value as SmoothGrid })} className={PICK}>
          <option value="">{t("score_smooth_off")}</option>
          {GRIDS.map((g) => <option key={g} value={g}>{g.endsWith("t") ? t("score_triplet", { grid: g.slice(0, -1) }) : g}</option>)}
        </select>
      </label>
      <label title={`${t("score_key")}: ${fixed ? t("score_key_fixed") : t("score_key_hint")}`} className="flex items-center gap-1.5"><span className={WORD}>{t("score_key")}</span>
        <select aria-label={t("score_key")} value={fixed || !tonality ? "" : tonalityText(tonality)} disabled={fixed} onChange={({ target }) => onTonality(target.value)} className={`${PICK} max-w-28 min-[1760px]:max-w-none disabled:opacity-60`}>
          <option value="">{fixed ? nameOf(score.tonality) : score?.tonalityFrom === "guessed" ? t("score_key_guessed", { name: nameOf(score.tonality) }) : t("score_key_auto")}</option>
          {!fixed && <optgroup label={t("scale_kind_major")}>{options(false)}</optgroup>}
          {!fixed && <optgroup label={t("chord_shape_m")}>{options(true)}</optgroup>}
        </select>
      </label>
      <label title={t("score_zoom")} className="flex items-center gap-1.5"><span className={WORD}>{t("score_zoom")}</span>
        <select aria-label={t("score_zoom")} value={zoom} onChange={({ target }) => setLook({ zoom: Number(target.value) })} className={PICK}>
          {ZOOMS.map((z) => <option key={z} value={z}>{z} %</option>)}
        </select>
      </label>
      <ScoreMenu
        fresh={fresh} disabled={!score || score.notes === 0}
        name={whole ? t("score_whole") : track?.name || t("track_unnamed")} trackName={whole ? null : track?.name || t("track_unnamed")}
      />
    </div>
  )
}
