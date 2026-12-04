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
  onCreated: () => void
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
      if (file) await bild3dApi.createFromUpload(projectId, file, opts)
      else await bild3dApi.createFromPath(projectId, picked, opts)
      setMsg({ tone: "info", text: t("studio.create_started") })
      setFile(null)
      onCreated()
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
          <input type="file" accept="image/png,image/jpeg,image/webp" aria-label={t("studio.create_upload")}
            onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPicked("") }}
            className="block w-full text-xs text-[#c9d3e3] file:mr-2 file:rounded-[4px] file:border-0 file:bg-[#163248] file:px-2 file:py-1 file:text-[#c8f2ff]" />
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
