import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import { bild3dApi } from "../api"
import { errText } from "../errors"
import { imageName } from "../jobView"
import { clamp, CREATE_LIMITS } from "./studioView"
import { Field, inputCls, Note, NumberInput, Section } from "./ui"

interface Props {
  projectId: string
  /** Neuer Auftrag angelegt: die Seite wählt ihn sofort aus und zeigt den Fortschritt in der Szene. */
  onCreated: (jobId: string) => void
}

/** Reiter „Erzeugen“ (S0 in der Oberfläche): Bild hochladen oder aus dem Workspace wählen, Höhe und Dreiecke, Auftrag. */
export function CreateTab({ projectId, onCreated }: Props) {
  const { t } = useTranslation("bild3d")
  const [file, setFile] = useState<File | null>(null)
  const [picked, setPicked] = useState("")
  const [images, setImages] = useState<string[]>([])
  const [heightCm, setHeightCm] = useState(20)
  const [triangles, setTriangles] = useState(20000)
  const [quality, setQuality] = useState<"fast" | "good">("fast")
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: "info" | "bad"; text: string } | null>(null)

  useEffect(() => {
    if (!projectId) return
    bild3dApi.images(projectId).then((list) => setImages(list.map((i) => i.path))).catch(() => setImages([]))
  }, [projectId])

  const heightM = heightCm / 100
  const okHeight = Number.isFinite(heightM) && heightM >= CREATE_LIMITS.heightM[0] && heightM <= CREATE_LIMITS.heightM[1]
  const okTri = Number.isFinite(triangles) && triangles >= CREATE_LIMITS.triangles[0] && triangles <= CREATE_LIMITS.triangles[1]
  const canStart = !busy && (file || picked) && okHeight && okTri

  async function start() {
    if (!canStart) return
    setBusy(true)
    setMsg(null)
    const opts = { height_m: heightM, max_triangles: Math.round(clamp(triangles, 1000, 100000)), quality }
    try {
      const res = file ? await bild3dApi.createFromUpload(projectId, file, opts) : await bild3dApi.createFromPath(projectId, picked, opts)
      setMsg({ tone: "info", text: t("studio.create_started") })
      setFile(null)
      onCreated(res.job_id)
    } catch (e) {
      setMsg({ tone: "bad", text: errText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Section title={t("studio.create_image")}>
        <Field label={t("studio.create_upload")}>
          <span className="flex items-center gap-2">
            <span className="shrink-0 cursor-pointer rounded-[4px] bg-[#163248] px-2 py-1 text-xs text-[#c8f2ff] hover:bg-[#1b3d56]">{t("studio.create_choose")}</span>
            <span className="truncate text-xs text-[#9aa7bc]">{file ? file.name : t("studio.create_no_file")}</span>
          </span>
          <input type="file" accept="image/png,image/jpeg,image/webp" aria-label={t("studio.create_upload")} className="sr-only"
            onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPicked("") }} />
        </Field>
        <Field label={t("studio.create_pick")} hint={t("studio.create_pick_hint")}>
          <select value={picked} onChange={(e) => { setPicked(e.target.value); setFile(null) }} className={inputCls}
            aria-label={t("studio.create_pick")}>
            <option value="">{images.length ? t("studio.create_pick_none") : t("studio.create_pick_empty")}</option>
            {images.map((p) => <option key={p} value={p}>{imageName(p)} · {p}</option>)}
          </select>
        </Field>
      </Section>
      <Section title={t("studio.create_settings")}>
        <Field label={t("studio.create_height")} hint={t("studio.create_height_hint")}>
          <NumberInput label={t("studio.create_height")} value={heightCm} onChange={setHeightCm} min={0.1} max={10000} step={1}
            unit="cm" invalid={!okHeight} />
        </Field>
        <Field label={t("studio.create_triangles")} hint={t("studio.create_triangles_hint")}>
          <NumberInput label={t("studio.create_triangles")} value={triangles} onChange={setTriangles} min={1000} max={100000}
            step={1000} invalid={!okTri} />
        </Field>
        <Field label={t("studio.create_quality")}>
          <select value={quality} onChange={(e) => setQuality(e.target.value as "fast" | "good")} className={inputCls}
            aria-label={t("studio.create_quality")}>
            <option value="fast">{t("studio.quality_fast")}</option>
            <option value="good">{t("studio.quality_good")}</option>
          </select>
        </Field>
        <CockpitButton tone="primary" disabled={!canStart} onClick={start} data-testid="bild3d-create-start">
          {busy ? t("studio.busy") : t("studio.create_start")}
        </CockpitButton>
        {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      </Section>
    </>
  )
}
