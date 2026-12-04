import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { bedLines, H3C, modelScale, viewPosition, type Vec3, type ViewKey } from "./sceneMath"

/** Was die Szene zeigen soll. GLB aus Bild→3D ist in Metern (`unitToMm` 1000), STL aus „Druck vorbereiten“ in mm
 *  und mit Z oben (Blender-Export) – `zUp` dreht es in die Y-oben-Welt von three.js. */
export interface SceneSource {
  url: string
  kind: "glb" | "stl"
  unitToMm: number
  zUp?: boolean
  /** Auf diese Höhe (mm) skalieren statt echter Größe – z. B. „Vorher“ in derselben Höhe wie „Nachher“. */
  targetHeightMm?: number | null
}



export interface ModelInfo {
  size: Vec3
  triangles: number
  textured: boolean
}

interface Props {
  source: SceneSource | null
  view: ViewKey
  /** Erhöhen, um dieselbe Sicht erneut anzufahren (Knopf zweimal gedrückt). */
  viewNonce: number
  onInfo?: (info: ModelInfo | null) => void
}

/* three ist ohne Typen eingebunden (three-shim.d.ts). Die Szene hält ihre Objekte in einem Ref. */
/* eslint-disable @typescript-eslint/no-explicit-any */
/** Geladenes Modell: `wrap` wird skaliert/verschoben, `units` = Höhe in Datei-Einheiten (für die Skalierung). */
interface Entry { object: any; units: number; triangles: number; textured: boolean; info: ModelInfo }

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
 * Gemeinsame 3D-Szene des Studios: Druckbett des H3C (330 × 320 mm, Raster 10 mm), Modell in echter Größe (mm) mittig
 * auf dem Bett, Kamerasichten 0–6. Ein Reiterwechsel lässt die Szene stehen; geladene Modelle bleiben im Speicher, ein
 * Vorher/Nachher-Wechsel schaltet nur um.
 */
export function StudioScene({ source, view, viewNonce, onInfo }: Props) {
  const { t } = useTranslation("bild3d")
  const host = useRef<HTMLDivElement>(null)
  const ctx = useRef<Ctx | null>(null)
  const [ready, setReady] = useState(false)
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle")
  const radius = useRef(180)
  const onInfoRef = useRef(onInfo)
  onInfoRef.current = onInfo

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
        scene.background = new THREE.Color(0x1b1f27)
        scene.add(new THREE.AmbientLight(0xffffff, 1.3))
        const key = new THREE.DirectionalLight(0xffffff, 1.6)
        key.position.set(200, 400, 300)
        scene.add(key)
        const back = new THREE.DirectionalLight(0xffffff, 0.7)
        back.position.set(-300, 200, -300)
        scene.add(back)

        // Druckbett: dunkle Platte, Raster, heller Rahmen.
        const { grid, frame } = bedLines(10)
        const plate = new THREE.Mesh(new THREE.PlaneGeometry(H3C.x, H3C.z),
          new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.9 }))
        plate.rotation.x = -Math.PI / 2
        plate.position.y = -0.2
        scene.add(plate)
        const lines = (pts: number[], color: number) => {
          const g = new THREE.BufferGeometry()
          g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3))
          return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color }))
        }
        scene.add(lines(grid, 0x3a414d))
        scene.add(lines(frame, 0x8fa3bf))

        const camera = new THREE.PerspectiveCamera(35, (el.clientWidth || 600) / (el.clientHeight || 420), 1, 6000)
        const controls = new OrbitControls(camera, renderer.domElement)
        controls.enableDamping = true
        const holder = new THREE.Group()
        scene.add(holder)

        const gltf = new GLTFLoader()
        gltf.setMeshoptDecoder(MeshoptDecoder)
        const stl = new STLLoader()

        /** Skalieren (echte Größe oder Zielhöhe) und mittig auf das Bett stellen; gibt die Maße in mm zurück. */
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
          const size = box.getSize(new THREE.Vector3())
          e.info = { size: [size.x, size.y, size.z] as Vec3, triangles: e.triangles, textured: e.textured }
          return e.info
        }

        const load = async (s: SceneSource): Promise<Entry> => {
          let inner: any
          if (s.kind === "glb") {
            inner = (await gltf.loadAsync(s.url)).scene
          } else {
            const geo = await stl.loadAsync(s.url)
            geo.computeVertexNormals()
            inner = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xd9d2c3, roughness: 0.75 }))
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
          const entry: Entry = { object: wrap, units, triangles, textured, info: { size: [0, 0, 0], triangles, textured } }
          place(entry, s)
          return entry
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
  }, [])

  // Modell wechseln (aus dem Speicher oder neu laden).
  useEffect(() => {
    const c = ctx.current
    if (!ready || !c) return
    let stale = false
    for (const { object } of c.cache.values()) object.visible = false
    if (!source) { setState("idle"); onInfoRef.current?.(null); return }
    const key = source.url
    const hit = c.cache.get(key)
    const show = (entry: Entry) => {
      if (stale) return
      if (!entry.object.parent) c.holder.add(entry.object)
      entry.object.visible = true
      const [x, y, z] = c.place(entry, source).size
      radius.current = Math.max(Math.hypot(x, y, z) / 2, 20)
      c.controls.target.set(0, y / 2, 0)
      const p = viewPosition(view, [0, y / 2, 0], radius.current)
      c.camera.position.set(p[0], p[1], p[2])
      c.controls.update()
      setState("ready")
      onInfoRef.current?.(entry.info)
    }
    if (hit) { show(hit); return }
    setState("loading")
    c.load(source).then((entry) => {
      c.cache.set(key, entry)
      if (stale) { entry.object.visible = false; c.holder.add(entry.object); return }
      show(entry)
    }).catch(() => { if (!stale) { setState("error"); onInfoRef.current?.(null) } })
    return () => { stale = true }
    // Die Sicht wird beim Modellwechsel nur einmal angefahren, nicht bei jeder Sichtänderung (eigener Effekt).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, source?.url, source?.targetHeightMm])

  // Kamerasicht anfahren.
  useEffect(() => {
    const c = ctx.current
    if (!ready || !c) return
    const target = c.controls.target
    const p = viewPosition(view, [target.x, target.y, target.z], source ? radius.current : 260)
    c.camera.position.set(p[0], p[1], p[2])
    c.controls.update()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, view, viewNonce])

  return (
    <div className="relative h-full min-h-[320px] w-full overflow-hidden" data-scene={state}>
      <div ref={host} className="h-full w-full" />
      {state === "loading" && <p className="absolute inset-0 grid place-items-center text-sm text-[#9aa7bc]">{t("viewer_loading")}</p>}
      {state === "error" && <p className="absolute inset-0 grid place-items-center px-4 text-center text-sm text-rose-200">{t("viewer_error")}</p>}
      {state === "idle" && <p className="pointer-events-none absolute inset-x-0 top-3 text-center text-sm text-[#9aa7bc]">{t("studio.scene_empty")}</p>}
      <p className="pointer-events-none absolute bottom-2 left-3 text-xs text-[#9aa7bc]">{t("studio.scene_hint")}</p>
    </div>
  )
}
