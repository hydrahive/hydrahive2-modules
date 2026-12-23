import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { chordPitches, turnChords, type ChordShape } from "../../../edit/chordTool"
import { moveInScale, SCALE_KINDS, snapToScale, type ScaleKind } from "../../../edit/scales"
import { useStudio } from "../../store"
import { runNotes } from "../noteCommands"
import { pitchName, type Roll } from "../roll"
import { songScale } from "../songScale"
import { Group, PICK, Row } from "../ToolWindow"
import { canGhost } from "./ghosts"
import { CHORD_SHAPES, pickGhosts, pickMode, SCALE_MODES, trackScale, useHarmony, type ScaleMode } from "./harmonyStore"

/** Grundtöne ohne Oktave */
const ROOTS = Array.from({ length: 12 }, (_, i) => pitchName(i).replace(/-?\d+$/, ""))
const small = "px-2 py-1"

/** Inhalt des Fensters „Harmonie“: Tonleiter-Hilfe, Akkord-Werkzeug, Spuren im Hintergrund */
export function HarmonyPanel({ roll }: { roll: Roll }) {
  const { t } = useTranslation("tonstudio")
  const song = useStudio((s) => s.song)
  const { mode, own, shape, inversion, ghosts } = useHarmony()
  const fromSong = songScale(song)
  const picked = own ?? fromSong
  const scale = trackScale(song, roll.track, own)
  const empty = roll.pattern.notes.length === 0
  const others = song?.tracks.filter((track) => canGhost(track, roll.track)) ?? []
  const tones = chordPitches(60, { shape, scale }).length
  return (
    <div className="grid grid-cols-2 gap-x-5">
      <Group title={t("scale")}>
        {roll.track.instrument.drums ? <p>{t("scale_drums")}</p> : (
          <>
            <Row label={t("scale_help")}>
              <select aria-label={t("scale_help")} title={t("scale_help_hint")} value={mode} onChange={(e) => pickMode(e.target.value as ScaleMode)} className={PICK}>
                {SCALE_MODES.map((m) => <option key={m} value={m}>{t(`scale_mode_${m}`)}</option>)}
              </select>
            </Row>
            <Row label={t("scale_root")}>
              <select
                aria-label={t("scale_root")} value={own ? own.root : ""} className={PICK}
                onChange={(e) => useHarmony.setState({ own: e.target.value === "" ? null : { root: Number(e.target.value), kind: picked?.kind ?? "major" } })}
              >
                <option value="">{fromSong ? t("scale_song", { key: song?.key }) : t("scale_song_none")}</option>
                {ROOTS.map((name, root) => <option key={name} value={root}>{name}</option>)}
              </select>
            </Row>
            <Row label={t("scale_kind")}>
              <select
                aria-label={t("scale_kind")} value={picked?.kind ?? "major"} disabled={!picked} className={`${PICK} disabled:opacity-40`}
                onChange={(e) => useHarmony.setState({ own: { root: picked!.root, kind: e.target.value as ScaleKind } })}
              >
                {SCALE_KINDS.map((kind) => <option key={kind} value={kind}>{t(`scale_kind_${kind}`)}</option>)}
              </select>
            </Row>
            {!scale && <p className="text-[#fbbf24]">{t("scale_missing")}</p>}
            <div className="flex flex-wrap gap-1.5">
              <CockpitButton className={small} disabled={!scale || empty} title={t("scale_snap_hint")} onClick={() => runNotes("note_scale", roll, (p, chosen) => snapToScale(p, chosen, scale!))}>{t("scale_snap")}</CockpitButton>
              <CockpitButton className={small} disabled={!scale || empty} title={t("scale_steps_hint")} onClick={() => runNotes("note_steps", roll, (p, chosen) => moveInScale(p, chosen, scale!, 1))}>{t("scale_up")}</CockpitButton>
              <CockpitButton className={small} disabled={!scale || empty} title={t("scale_steps_hint")} onClick={() => runNotes("note_steps", roll, (p, chosen) => moveInScale(p, chosen, scale!, -1))}>{t("scale_down")}</CockpitButton>
            </div>
          </>
        )}
      </Group>
      <div>
        <Group title={t("chord_tool")}>
          <Row label={t("chord_shape")}>
            <select aria-label={t("chord_shape")} title={t("chord_tool_hint")} value={shape} onChange={(e) => useHarmony.setState({ shape: e.target.value as ChordShape, inversion: 0 })} className={PICK}>
              {CHORD_SHAPES.map((s) => {
                const id = s || "major"
                return <option key={id} value={s}>{t(`chord_shape_${id}`)}</option>
              })}
            </select>
          </Row>
          <Row label={t("chord_inversion")}>
            <select aria-label={t("chord_inversion")} value={inversion} onChange={(e) => useHarmony.setState({ inversion: Number(e.target.value) })} className={PICK}>
              {Array.from({ length: tones }, (_, i) => <option key={i} value={i}>{i === 0 ? t("chord_inversion_none") : t("chord_inversion_n", { n: i })}</option>)}
            </select>
          </Row>
          <div className="flex flex-wrap gap-1.5">
            <CockpitButton className={small} disabled={empty} title={t("chord_turn_hint")} onClick={() => runNotes("note_turn", roll, (p, chosen) => turnChords(p, chosen, 1))}>{t("chord_turn_up")}</CockpitButton>
            <CockpitButton className={small} disabled={empty} title={t("chord_turn_hint")} onClick={() => runNotes("note_turn", roll, (p, chosen) => turnChords(p, chosen, -1))}>{t("chord_turn_down")}</CockpitButton>
          </div>
        </Group>
        <Group title={t("ghosts")}>
          <Row label={t("ghosts_show")}>
            <select
              aria-label={t("ghosts_show")} title={t("ghosts_hint")} className={`w-40 ${PICK}`} onChange={(e) => pickGhosts(e.target.value)}
              value={ghosts === "all" || others.some((track) => track.id === ghosts) ? ghosts : "off"}
            >
              <option value="off">{t("ghosts_off")}</option>
              <option value="all">{t("ghosts_all")}</option>
              {others.map((track) => <option key={track.id} value={track.id}>{track.name || t("track_unnamed")}</option>)}
            </select>
          </Row>
        </Group>
      </div>
    </div>
  )
}
