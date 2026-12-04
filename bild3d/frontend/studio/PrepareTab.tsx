import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { Job } from "../types"
import { invalidPrepFields, PREP_LIMITS, jobLabel } from "./studioView"
import type { PrepParams } from "./types"
import { Field, Note, NumberInput, Section } from "./ui"

interface Props {
  job: Job | null
  params: PrepParams
  onParams: (p: PrepParams) => void
  busy: boolean
  onStart: () => void
  message: { tone: "info" | "bad"; text: string } | null
}

/** Reiter „Druck vorbereiten“ (S1), linke Leiste: Einstellungen für das gewählte Modell und Start. Bericht rechts. */
export function PrepareTab({ job, params, onParams, busy, onStart, message }: Props) {
  const { t } = useTranslation("bild3d")
  const bad = invalidPrepFields(params)
  const set = (k: keyof PrepParams) => (v: number) => onParams({ ...params, [k]: v })
  if (!job) return <Section title={t("studio.prepare_title")}><Note>{t("studio.prepare_pick_first")}</Note></Section>
  return (
    <Section title={t("studio.prepare_title")}>
      <p className="text-xs text-[#c9d3e3]">{t("studio.prepare_for", { name: jobLabel(job) })}</p>
      <Field label={t("studio.prepare_height")} hint={t("studio.prepare_height_hint")}>
        <NumberInput label={t("studio.prepare_height")} value={params.height_mm} onChange={set("height_mm")}
          min={PREP_LIMITS.height_mm[0]} max={PREP_LIMITS.height_mm[1]} step={1} unit="mm" invalid={bad.includes("height_mm")} />
      </Field>
      <Field label={t("studio.prepare_base")} hint={t("studio.prepare_base_hint")}>
        <NumberInput label={t("studio.prepare_base")} value={params.base_mm} onChange={set("base_mm")}
          min={PREP_LIMITS.base_mm[0]} max={PREP_LIMITS.base_mm[1]} step={0.5} unit="mm" invalid={bad.includes("base_mm")} />
      </Field>
      <Field label={t("studio.prepare_hollow")} hint={t("studio.prepare_hollow_hint")}>
        <NumberInput label={t("studio.prepare_hollow")} value={params.hollow_mm} onChange={set("hollow_mm")}
          min={PREP_LIMITS.hollow_mm[0]} max={PREP_LIMITS.hollow_mm[1]} step={0.5} unit="mm" invalid={bad.includes("hollow_mm")} />
      </Field>
      <Field label={t("studio.prepare_voxel")} hint={t("studio.prepare_voxel_hint")}>
        <NumberInput label={t("studio.prepare_voxel")} value={params.voxel_mm} onChange={set("voxel_mm")}
          min={PREP_LIMITS.voxel_mm[0]} max={PREP_LIMITS.voxel_mm[1]} step={0.1} unit="mm" invalid={bad.includes("voxel_mm")} />
      </Field>
      <CockpitButton tone="primary" disabled={busy || bad.length > 0} onClick={onStart} data-testid="bild3d-prepare-start">
        {busy ? t("studio.busy") : t("studio.prepare_start")}
      </CockpitButton>
      {bad.length > 0 && <Note tone="warn">{t("studio.prepare_invalid")}</Note>}
      {message && <Note tone={message.tone}>{message.text}</Note>}
    </Section>
  )
}
