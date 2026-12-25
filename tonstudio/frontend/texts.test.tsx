// Die Texte laden mit der Seite nach (Start-Bundle). Geprüft: beide Sprachen gleich, kein benutzter Schlüssel fehlt.
// Das erste Rendern prüft texts.render.test.tsx.
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import i18n from "@/i18n"
import { i18n as startTexte } from "./index"
import { GROUPS } from "./libraryView"
import { BLOCK_ACTIONS } from "./studio/blockActions"
import { CLIP_ACTIONS } from "./studio/clipActions"
import { GROUP_ACTIONS } from "./studio/groupActions"
import { LOWER_TABS } from "./studio/lowerStore"
import { SECTION_ACTIONS, SECTION_KINDS } from "./studio/sectionActions"
import { TRACK_ACTIONS } from "./studio/trackActions"
import { ROLL_TOOLS } from "./studio/piano/rollTool"
import { SYLLABLE_LANGUAGES } from "./core/syllables"
import { EVENT_KINDS } from "./edit/eventFields"
import { COLUMNS } from "./studio/list/listText"
import { ACTION_FIELDS, ACTION_NAMES, CHORD_ROLES, EDGES, MATCHES, TEST_NAMES } from "./edit/logicalRule"
import { PRESET_IDS } from "./edit/logicalPresets"
import { SCOPES } from "./studio/logical/logicalStore"
import { ACTION_FORM, TEST_FORM } from "./studio/logical/ruleForm"
import { CURVE_TOOLS } from "./studio/automation/automationStore"
import { LANE_KINDS } from "./studio/beat/laneModel"
import { STRIPS } from "./studio/strips"
import { TARGET_IDS } from "./studio/mixer/loudnessModel"
import { MIX_FUNCTIONS } from "./studio/launch/deviceStore"
import { EFFECTS } from "./studio/launch/lights"
import { RECORD_MODES } from "./studio/record/RecordOptions"
import { CHOICES, stepsOf } from "./studio/export/exportModel"
import { EDIT_KINDS, EDIT_PROBLEMS, INSTRUMENT_IDS } from "./studio/produce/editPrompt"
import { EVEN_HINTS } from "./studio/produce/compareStore"
import { STYLE_IDS, VOICES } from "./studio/produce/prompt"
import { BANDS, ECHO_NOTES, EFFECTS as FX_NAMES, FILTER_TYPES, RANGES, SENDS } from "./edit/effectModel"
import { CHAINS, PRESETS } from "./edit/effectPresets"
import { DYNAMICS } from "./edit/dynamicsModel"
import { SIDECHAIN_PRESETS } from "./edit/dynamics"
import { startBeats } from "./beats/startBeats"
import { EXAMPLE, TEMPLATES } from "./templates"
import { ARPEGGIO_MODES } from "./edit/arpeggio"
import { SCALE_KINDS } from "./edit/scales"
import { CHORD_SHAPES, SCALE_MODES } from "./studio/piano/harmony/harmonyStore"
import { GRID_KINDS, TRANSFORMS } from "./studio/piano/noteCommands"
import { NAMED_LANES } from "./studio/piano/lanes/laneModel"
import { LANE_SHAPES } from "./studio/piano/lanes/laneStore"
import { SNAP_MODES } from "./studio/timeline/grid"
import { de, en, registerTonstudioTexts } from "./texts"
import { STYLES } from "./easy/easyStore"
import { STEPS } from "./easy/EasyStudio"
import { MORE } from "./easy/MoreDialog"
import { PAD_PIECES } from "./easy/padSong"
import { TRACK_KEYS } from "./easy/trackNames"

const MORE_IDS = Object.values(MORE).flatMap((all) => all.map((x) => x.id))

const DATEIEN = ["", "easy/", "studio/", "studio/timeline/", "studio/piano/", "studio/piano/lanes/", "studio/piano/input/", "studio/piano/harmony/", "studio/beat/", "studio/list/", "studio/lyrics/", "studio/logical/", "studio/slots/", "studio/pads/", "studio/record/", "studio/midi/", "studio/produce/", "studio/export/", "studio/launch/", "studio/mixer/", "studio/automation/"].flatMap((dir) => readdirSync(join(__dirname, dir)).map((n) => dir + n))
  .filter((n) => /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n))
  .map((n) => ({ n, text: readFileSync(join(__dirname, n), "utf8") }))

const QUELLEN = DATEIEN.filter(({ text }) => text.includes('useTranslation("tonstudio")'))
/** Bezeichnungen aller Änderungen am Song, `change("…"`: Jede steht im Tooltip von Rückgängig. */
const SCHRITTE = [...new Set(DATEIEN.flatMap(({ n, text }) => (/^(studio|easy)\//.test(n) ? [...text.matchAll(/\b(?:change|editParts|editSong|added|runNotes|change|deleteNotes|enter)\("(\w+)"/g)].map((m) => m[1]) : [])))]

// Zusammengesetzte Schlüssel: jede Vorlage im Code braucht hier ihre möglichen Werte.
const VORLAGEN: Record<string, string[]> = {
  "group_${g}": GROUPS,
  "origin_${item.origin}": ["generated", "upload", "project", "template", "recording"],
  "produce_style_${wish.style}": STYLE_IDS,
  "produce_style_${id}": STYLE_IDS,
  "produce_style_${style}": STYLE_IDS,
  "export_about_${value.format}": [...CHOICES.format],
  "export_loudness_about_${value.loudness}": [...CHOICES.loudness],
  "export_step_${step}": stepsOf("package"),
  "mic_${name}": ["echoCancellation", "noiseSuppression", "autoGainControl"],
  "mic_done_${place}": ["track", "library", "empty"],
  "export_kind_${x}": [...CHOICES.kind],
  "export_kind_about_${value.kind}": [...CHOICES.kind],
  "export_over_${report.over}": ["clipped", "between"],
  "export_problem_${e.code}": ["no_song", "empty", "no_loop", "missing", "too_long", "silent"],
  "export_problem_${error.code}": ["no_song", "empty", "no_loop", "missing", "too_long", "silent"],
  "produce_faith_${f}": ["close", "free"],
  "produce_voice_${v}": [...VOICES],
  "produce_problem_${problem}": ["empty", "short", "long"],
  "produce_even_${hint}": [...EVEN_HINTS],
  "lyrics_language_${x}": [...SYLLABLE_LANGUAGES],
  "edit_kind_${x}": [...EDIT_KINDS],
  "edit_did_${job.edit.kind}": [...EDIT_KINDS],
  "edit_name_${kind}": [...EDIT_KINDS],
  "edit_instrument_${id}": INSTRUMENT_IDS,
  "edit_instrument_${x}": INSTRUMENT_IDS,
  "edit_problem_${problem}": [...EDIT_PROBLEMS],
  "produce_step_${step}": ["render", "upload", "order"],
  "produce_error_${job.code}": ["recitation", "prohibited", "credit", "timeout", "no_key", "empty"],
  "midi_step_${step}": ["read", "upload", "create"],
  "block_${action}": [...BLOCK_ACTIONS],
  "block_key_${action}": [...BLOCK_ACTIONS],
  "track_${action}": [...TRACK_ACTIONS],
  "track_key_${action}": [...TRACK_ACTIONS],
  "group_${action}": [...GROUP_ACTIONS],
  "group_key_${action}": [...GROUP_ACTIONS],
  "quiet_${quietBy}": ["solo", "group"],
  "quiet_${quietBy}_short": ["solo", "group"],
  "section_${action}": [...SECTION_ACTIONS],
  "section_key_${action}": [...SECTION_ACTIONS],
  "kind_${kind}": [...SECTION_KINDS],
  "kind_${s.kind}": [...SECTION_KINDS],
  "kind_${section.kind}": [...SECTION_KINDS],
  "edit_hint_${hint}": ["proposal_lyrics_changed", "proposal_lyrics_unsaved", "score_muted", "score_range", "score_taken", "score_drums", "paste", "list_place", "paste_audio", "split", "glue", "release", "section", "frozen", "paste_bank", "paste_pads", "paste_bank_pads", "mic_full", "mic_rate", "tempo", "signature", "signature_same", "ramp", "audio_tempo", "chords_none", "chords_unclear", "chords_same", "notes_same", "notes_place", "notes_clip", "step_full", "step_tie", "step_back", "step_chord", "midi_samples", "record_none", "record_full", "live_record", "pads_full", "clip_bars"],
  "strip_${kind}": [...STRIPS],
  "strip_hint_${kind}": [...STRIPS],
  "strip_add_${kind}": [...STRIPS],
  "strip_edit_${spot.kind}": [...STRIPS],
  "frozen_${state}": ["ready", "working", "waiting", "memory", "failed"],
  "transform_${what}": [...TRANSFORMS],
  "grid_${kind}": [...GRID_KINDS],
  "scale_kind_${kind}": [...SCALE_KINDS],
  "scale_mode_${m}": [...SCALE_MODES],
  "chord_shape_${id}": CHORD_SHAPES.map((s) => s || "major"),
  "arp_mode_${mode}": [...ARPEGGIO_MODES],
  "record_mode_${m}": [...RECORD_MODES],
  "record_mode_hint_${mode}": [...RECORD_MODES],
  "midi_state_${state}": ["off", "asking", "denied", "unsupported", "insecure"],
  "beat_lane_${k}": [...LANE_KINDS],
  "beat_lane_${kind}": [...LANE_KINDS],
  "beat_lane_hint_${k}": [...LANE_KINDS],
  "template_${id}": ["blank", EXAMPLE.id, ...TEMPLATES.map((x) => x.id)],
  "template_about_${id}": ["blank", EXAMPLE.id, ...TEMPLATES.map((x) => x.id)],
  "template_${start}": ["blank", EXAMPLE.id, ...TEMPLATES.map((x) => x.id)],
  "startbeat_${id}": startBeats.map((b) => b.id),
  "startbeat_${b.id}": startBeats.map((b) => b.id),
  "lane_name_${id}": [...NAMED_LANES],
  "lane_shape_${s}": [...LANE_SHAPES],
  "lane_shape_hint_${s}": [...LANE_SHAPES],
  "snap_${mode}": [...SNAP_MODES],
  "piano_tool_${name}": [...ROLL_TOOLS],
  "piano_tool_hint_${name}": [...ROLL_TOOLS],
  "step_${label}": SCHRITTE,
  "proposal_kind_${kind}": ["beat", "bass", "melody", "accompaniment", "arrangement", "lyrics", "mix"],
  "proposal_lyrics_is_${line.kind}": ["added", "removed"],
  "proposal_is_${state}": ["accepted", "discarded"],
  "proposal_said_${state}": ["accepted", "discarded", "open"],
  "edit_hint_${why}": ["score_muted", "score_range", "score_taken", "score_drums"],
  "score_paper_${n}": ["a4", "a4_wide", "letter"],
  "score_empty_${empty}": ["none", "audio", "many", "silent"],
  "score_empty_${empty}_text": ["none", "audio", "many", "silent"],
  "clip_do_${action}": [...CLIP_ACTIONS],
  "clip_${side}": ["fade_in", "fade_out"],
  "clip_wave_${state}": ["loading", "missing", "large"],
  "fx_chain_${id}": Object.keys(CHAINS),
  "sidechain_preset_${id}": Object.keys(SIDECHAIN_PRESETS),
  "loudness_target_${id}": [...TARGET_IDS],
  "automation_tool_${name}": [...CURVE_TOOLS],
  "automation_tool_hint_${name}": [...CURVE_TOOLS],
  "fx_${resting}": [...FX_NAMES],
  "fx_${name}": [...FX_NAMES],
  "fx_${send}": [...SENDS],
  "fx_note_${note}": Object.keys(ECHO_NOTES),
  "fx_band_${band}": [...BANDS],
  "fx_filter_${type}": [...FILTER_TYPES],
  "fx_field_${field}": [...new Set(Object.values({ ...RANGES, ...DYNAMICS }).flatMap((part) => Object.keys(part)))],
  "fx_preset_${of}_${id}": Object.entries(PRESETS).flatMap(([of, all]) => Object.keys(all).map((id) => `${of}_${id}`)),
  "launch_mix_${what}": [...MIX_FUNCTIONS],
  "launch_note_${move}": ["up", "down", "left", "right"],
  "launch_layout_${x}": ["scale", "chromatic"],
  "launch_light_${x}": ["off", ...EFFECTS],
  "scale_kind_${k}": [...SCALE_KINDS],
  "list_col_${c}": [...COLUMNS],
  "list_col_${p.column}": [...COLUMNS],
  "logical_test_${name}": TEST_NAMES,
  "logical_do_${name}": ACTION_NAMES,
  "logical_slot_${slot.name}": [...new Set(Object.values({ ...TEST_FORM, ...ACTION_FORM }).flatMap((slots) => slots.map((x) => x.name)))],
  "logical_pick_${x}": [...EVENT_KINDS, ...ACTION_FIELDS, ...CHORD_ROLES, ...EDGES],
  "logical_match_${m}": [...MATCHES],
  "logical_scope_${s}": [...SCOPES],
  "logical_how_${c.how}": ["deleted", "added"],
  "logical_preset_${id}": [...PRESET_IDS],
  "list_kind_${kind}": [...EVENT_KINDS],
  "list_kinds_${kind}": [...EVENT_KINDS],
  "lane_name_cc${n}": NAMED_LANES.flatMap((id) => (id.startsWith("cc") ? [id.slice(2)] : [])),
  "lower_${id}": [...LOWER_TABS],
  "lower_${tab}": [...LOWER_TABS],
  "lower_about_${tab}": [...LOWER_TABS],
  "view_${v}": ["studio", "library"],
  "easy_step_${step}": [...STEPS], "easy_step_${next}": [...STEPS],
  "easy_title_${page}": [...STEPS, "pads"], "easy_text_${page}": [...STEPS, "pads"], "easy_more_${page}": [...STEPS, "pads"],
  "easy_do_${more.id}": MORE_IDS, "easy_do_${more.id}_text": MORE_IDS,
  "easy_style_${style}": STYLES, "easy_style_about_${style}": STYLES, "easy_song_${x}": STYLES,
  "easy_track_${key}": TRACK_KEYS, "easy_part_${s.kind}": [...SECTION_KINDS],
  "easy_pad_${id}": ["drums", "bass", "keys", "melody", "file"], "easy_piece_${id}": [...PAD_PIECES],
}

function benutzt(): string[] {
  return QUELLEN.flatMap(({ n, text }) => [...text.matchAll(/\bt\(\s*(?:"([^"]+)"|`([^`]+)`|([^\s)]))/g)].flatMap((m) => {
    if (m[1]) return [m[1]]
    const werte = m[2] ? VORLAGEN[m[2]] : undefined
    if (!werte) throw new Error(`${n}: Schlüssel nicht prüfbar: ${m[0]}`)
    return werte.map((w) => m[2].replace(/\$\{[^}]+\}(_\$\{[^}]+\})?/, w))
  }))
}

describe("Texte (tonstudio)", () => {
  it("de und en haben dieselben Schlüssel, keiner ist leer", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(de).sort())
    expect([...Object.values(de), ...Object.values(en)].filter((v) => !v.trim())).toEqual([])
  })

  it("jeder in der Oberfläche benutzte Schlüssel existiert", () => {
    const da = new Set([...Object.keys(de), ...Object.keys(startTexte.de.tonstudio)])
    const schluessel = [...new Set(benutzt())]
    expect(QUELLEN.length).toBeGreaterThanOrEqual(5)
    expect(SCHRITTE).toEqual(expect.arrayContaining(["gain", "move", "block_mute"]))
    expect(schluessel.length).toBeGreaterThan(40)
    expect(schluessel.filter((k) => !da.has(k) && !(da.has(`${k}_one`) && da.has(`${k}_other`)))).toEqual([])
  })

  it("jeder Start-Beat hat einen eigenen Namen, und kein Name ist übrig", () => {
    const schluessel = VORLAGEN["startbeat_${id}"].map((id) => `startbeat_${id}`).sort()
    for (const texte of [de, en] as Record<string, string>[]) {
      expect(Object.keys(texte).filter((k) => k.startsWith("startbeat_")).sort()).toEqual(schluessel)
      expect(new Set(schluessel.map((k) => texte[k])).size).toBe(schluessel.length)
    }
  })

  it("jede Voreinstellung der Seitenkette hat einen Namen, und keiner ist übrig", () => {
    const schluessel = VORLAGEN["sidechain_preset_${id}"].map((id) => `sidechain_preset_${id}`).sort()
    for (const texte of [de, en]) expect(Object.keys(texte).filter((k) => k.startsWith("sidechain_preset_")).sort()).toEqual(schluessel)
  })

  it("im Start stehen nur die Menü-Texte", () => {
    for (const lng of ["de", "en"] as const) {
      expect(Object.keys(startTexte[lng].tonstudio).sort()).toEqual(["title", "tonstudio"])
    }
    const index = readFileSync(join(__dirname, "index.tsx"), "utf8")
    expect([...index.matchAll(/^import .* from "([^"]+)"/gm)].map((m) => m[1])).toEqual(["@/shared/lazyPage"])
  })

  it("Menü-Texte bleiben beim Nachladen erhalten", () => {
    registerTonstudioTexts()
    expect(i18n.getFixedT("de", "tonstudio")("title")).toBe("Tonstudio")
    expect(i18n.getFixedT("en", "tonstudio")("title")).toBe("Sound studio")
  })
})
