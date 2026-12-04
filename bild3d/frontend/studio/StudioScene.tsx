import { useEffect, useRef, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { bedLines, frameFor, H3C, modelScale, viewPosition, volumeLines, type Vec3, type ViewKey } from "./sceneMath"

/** Was die Szene zeigen soll. GLB aus Bild→3D ist in Metern (`unitToMm` 1000), STL aus „Druck vorbereiten“ in mm
 *  und mit Z oben (Blender-Export) – `zUp` dreht es in die Y-oben-Welt von three.js. */
export interface SceneSource {
  url: string
  kind: "glb" | "stl"
  unitToMm: number
  zUp?: boolean
  /** Auf diese Höhe (mm) skalieren statt echter Größe – die Szene zeigt immer die Druckgröße. */
  targetHeightMm?: number | null
}

export interface ModelInfo {
  /** Maße in der Szene (mm, Druckgröße). */
  size: Vec3
  /** Echte Höhe der Datei in mm (bei GLB in Metern gespeichert → ×1000). */
  fileHeightMm: number
  triangles: number
  textured: boolean
}

interface Props {
  source: SceneSource | null
  view: ViewKey
  /** Erhöhen, um dieselbe Sicht erneut anzufahren (Knopf zweimal gedrückt). */
  viewNonce: number
  /** „bed“ = ganze Bettfläche im Bild (Standard), „model“ = Modell füllt das Bild. */
  frame: "bed" | "model"
  onInfo?: (info: ModelInfo | null) => void
  /** Überlagerung in der Szene (z. B. Fortschritt eines laufenden Auftrags). */
  overlay?: ReactNode
}

/* three ist ohne Typen eingebunden (three-shim.d.ts). Die Szene hält ihre Objekte in einem Ref. */
/* eslint-disable @typescript-eslint/no-explicit-any */
/** Geladenes Modell: `object` wird skaliert/verschoben, `units` = Höhe in Datei-Einheiten. */
interface Entry { object: any; units: number; triangles: number; textured: boolean }

interface Ctx {
  THREE: any
  renderer: any
  scene: any
  camera: any
  controls: any
  holder: any
  cache: Map<string, Entry>
  load: (s: SceneSource) => Promise<Entry>
  place: (e: Entry, s: SceneSource) => ModelInfo
  frame: number
  observer: ResizeObserver | null
}

function disposeTree(root: any) {
  root.traverse((o: any) => {
    if (o.isMesh || o.isLineSegments) {
      o.geometry?.dispose?.()
      const mats = Array.isArray(o.material) ? o.material : [o.material]
      for (const m of mats) { m?.map?.dispose?.(); m?.dispose?.() }
    }
  })
}

/**
 * Gemeinsame 3D-Szene des Studios. Bezug ist das **Druckbett** des H3C (wie Bambu Studio `zoom_to_bed`): helle Platte
 * 330 × 320 mm, Raster 10 mm mit kräftigen 50-mm-Linien, Bauraum 325 mm als Drahtquader. Das Modell steht mittig in
 * Druckgröße (mm). Ein Reiterwechsel lässt die Szene stehen; geladene Modelle bleiben im Speicher.
 */
export function StudioScene({ source, view, viewNonce, frame, onInfo, overlay }: Props) {
  const { t } = useTranslation("bild3d")
  const host = useRef<HTMLDivElement>(null)
  const ctx = useRef<Ctx | null>(null)
  const [ready, setReady] = useState(false)
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle")
  const size = useRef<Vec3 | null>(null)
  const onInfoRef = useRef(onInfo)
  onInfoRef.current = onInfo

  const aim = (c: Ctx, v: ViewKey) => {
    const f = frameFor(frame, size.current)
    c.controls.target.set(f.target[0], f.target[1], f.target[2])
    const p = viewPosition(v, f.target, f.radius)
    c.camera.position.set(p[0], p[1], p[2])
    c.controls.update()
  }

  // Szene einmal aufbauen.
  useEffect(() => {
    const el = host.current
    if (!el) return
    let disposed = false
    ;(async () => {
      try {
        const THREE = await import("three")
        const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js")
        const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js")
        const { MeshoptDecoder } = await import("three/examples/jsm/libs/meshopt_decoder.module.js")
        const { STLLoader } = await import("three/examples/jsm/loaders/STLLoader.js")
        if (disposed) return
        const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
        renderer.setSize(el.clientWidth || 600, el.clientHeight || 420)
        el.appendChild(renderer.domElement)
        const scene = new THREE.Scene()
        scene.background = new THREE.Color(0x161a21)
        scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3f48, 1.6))
        const key = new THREE.DirectionalLight(0xffffff, 1.8)
        key.position.set(250, 500, 350)
        scene.add(key)
        const back = new THREE.DirectionalLight(0xffffff, 0.6)
        back.position.set(-300, 250, -350)
        scene.add(back)

        // Druckbett: helle Platte (Bambu-ähnliches Grau), Raster 10/50 mm, Rand, Bauraum.
        const plate = new THREE.Mesh(new THREE.BoxGeometry(H3C.x, 3, H3C.z),
          new THREE.MeshStandardMaterial({ color: 0x3b414b, roughness: 0.9, metalness: 0.0 }))
        plate.position.y = -1.6
        scene.add(plate)
        const lines = (pts: number[], color: number, opacity = 1) => {
          const g = new THREE.BufferGeometry()
          g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3))
          const m = new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity })
          return new THREE.LineSegments(g, m)
        }
        const { minor, major, frame: rim } = bedLines(10, 5)
        const lift = (pts: number[]) => pts.map((v, i) => (i % 3 === 1 ? v + 0.15 : v))
        scene.add(lines(lift(minor), 0x59616d))
        // Hauptlinien (50 mm) zweimal leicht versetzt = sichtbar dicker (WebGL zeichnet Linien immer 1 px breit).
        scene.add(lines(lift(major), 0xc4ceda))
        scene.add(lines(lift(major).map((v, i) => (i % 3 === 0 ? v + 0.6 : v)), 0xc4ceda))
        scene.add(lines(lift(rim), 0xdfe6ef))
        scene.add(lines(volumeLines(), 0x7f8ba0, 0.45))

        const camera = new THREE.PerspectiveCamera(35, (el.clientWidth || 600) / (el.clientHeight || 420), 1, 8000)
        const controls = new OrbitControls(camera, renderer.domElement)
        controls.enableDamping = true
        controls.maxDistance = 2500
        const holder = new THREE.Group()
        scene.add(holder)

        const gltf = new GLTFLoader()
        gltf.setMeshoptDecoder(MeshoptDecoder)
        const stl = new STLLoader()

        /** Skalieren (Zielhöhe oder echte Größe) und mittig aufs Bett stellen; gibt die Maße in mm zurück. */
        const place = (e: Entry, s: SceneSource): ModelInfo => {
          const wrap = e.object
          wrap.position.set(0, 0, 0)
          wrap.scale.setScalar(modelScale(e.units, s.unitToMm, s.targetHeightMm))
          wrap.updateMatrixWorld(true)
          let box = new THREE.Box3().setFromObject(wrap)
          const c = box.getCenter(new THREE.Vector3())
          wrap.position.set(-c.x, -box.min.y, -c.z)
          wrap.updateMatrixWorld(true)
          box = new THREE.Box3().setFromObject(wrap)
          const sz = box.getSize(new THREE.Vector3())
          return { size: [sz.x, sz.y, sz.z], fileHeightMm: e.units * s.unitToMm, triangles: e.triangles, textured: e.textured }
        }

        const load = async (s: SceneSource): Promise<Entry> => {
          let inner: any
          if (s.kind === "glb") {
            inner = (await gltf.loadAsync(s.url)).scene
          } else {
            const geo = await stl.loadAsync(s.url)
            geo.computeVertexNormals()
            inner = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xd9d2c3, roughness: 0.7 }))
          }
          if (s.zUp) inner.rotation.x = -Math.PI / 2
          const wrap = new THREE.Group()
          wrap.add(inner)
          const units = new THREE.Box3().setFromObject(wrap).getSize(new THREE.Vector3()).y
          let triangles = 0
          let textured = false
          wrap.traverse((o: any) => {
            if (!o.isMesh) return
            const g = o.geometry
            triangles += Math.round((g.index ? g.index.count : g.attributes.position.count) / 3)
            const mats = Array.isArray(o.material) ? o.material : [o.material]
            if (g.attributes.color || mats.some((m: any) => m?.map)) textured = true
          })
          return { object: wrap, units, triangles, textured }
        }

        let frameId = 0
        const loop = () => { controls.update(); renderer.render(scene, camera); frameId = requestAnimationFrame(loop); if (ctx.current) ctx.current.frame = frameId }
        const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
          const w = el.clientWidth || 600
          const h = el.clientHeight || 420
          camera.aspect = w / h
          camera.updateProjectionMatrix()
          renderer.setSize(w, h)
        })
        observer?.observe(el)
        ctx.current = { THREE, renderer, scene, camera, controls, holder, cache: new Map(), load, place, frame: 0, observer }
        aim(ctx.current, "0")
        loop()
        setReady(true)
      } catch {
        if (!disposed) setState("error")
      }
    })()
    return () => {
      disposed = true
      const c = ctx.current
      if (!c) return
      cancelAnimationFrame(c.frame)
      c.observer?.disconnect()
      c.controls.dispose()
      disposeTree(c.scene)
      for (const { object } of c.cache.values()) disposeTree(object)
      c.renderer.dispose()
      c.renderer.domElement.remove()
      ctx.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Modell wechseln (aus dem Speicher oder neu laden) bzw. Zielhöhe ändern.
  useEffect(() => {
    const c = ctx.current
    if (!ready || !c) return
    let stale = false
    for (const { object } of c.cache.values()) object.visible = false
    if (!source) { size.current = null; setState("idle"); onInfoRef.current?.(null); aim(c, view); return }
    const key = source.url
    const show = (entry: Entry) => {
      if (stale) return
      if (!entry.object.parent) c.holder.add(entry.object)
      entry.object.visible = true
      const info = c.place(entry, source)
      const first = size.current === null
      size.current = info.size
      if (first || frame === "model") aim(c, view)
      setState("ready")
      onInfoRef.current?.(info)
    }
    const hit = c.cache.get(key)
    if (hit) { show(hit); return }
    setState("loading")
    c.load(source).then((entry) => {
      c.cache.set(key, entry)
      if (stale) { entry.object.visible = false; c.holder.add(entry.object); return }
      show(entry)
    }).catch(() => { if (!stale) { setState("error"); onInfoRef.current?.(null) } })
    return () => { stale = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, source?.url, source?.targetHeightMm])

  // Kamerasicht bzw. Rahmen anfahren.
  useEffect(() => {
    const c = ctx.current
    if (!ready || !c) return
    aim(c, view)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, view, viewNonce, frame])

  return (
    <div className="relative h-full min-h-[320px] w-full overflow-hidden" data-scene={state}>
      <div ref={host} className="h-full w-full" />
      <p className="pointer-events-none absolute left-3 top-2 text-[11px] font-bold text-[#c9d3e3]/80" data-testid="bild3d-bed-label">
        {t("studio.bed_label")}
      </p>
      {state === "loading" && <p className="absolute inset-0 grid place-items-center text-sm text-[#c9d3e3]">{t("viewer_loading")}</p>}
      {state === "error" && <p className="absolute inset-0 grid place-items-center px-4 text-center text-sm text-rose-200">{t("viewer_error")}</p>}
      {overlay && <div className="absolute inset-x-0 top-10 flex justify-center px-4">{overlay}</div>}
      <p className="pointer-events-none absolute bottom-2 left-3 text-xs text-[#9aa7bc]">{t("studio.scene_hint")}</p>
    </div>
  )
}
