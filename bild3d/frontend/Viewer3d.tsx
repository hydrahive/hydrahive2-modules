import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

interface Props {
  url: string
}

interface Disposable { dispose(): void }
/** Was beim Aufräumen von einem Mesh gebraucht wird (three ist ohne Typen eingebunden, siehe three-shim.d.ts). */
interface MeshLike { isMesh?: boolean; geometry: Disposable; material: Disposable & { map?: Disposable | null } }

/**
 * Fertiges Modell drehbar ansehen: three.js, GLTFLoader, MeshoptDecoder (die Modelle sind mit EXT_meshopt_compression
 * verkleinert) und OrbitControls. three wird erst beim Öffnen geladen, die Seite selbst bleibt klein.
 */
export function Viewer3d({ url }: Props) {
  const { t } = useTranslation("bild3d")
  const host = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<"loading" | "ready" | "error">("loading")

  useEffect(() => {
    const el = host.current
    if (!el) return
    let disposed = false
    let cleanup = () => {}
    ;(async () => {
      try {
        const THREE = await import("three")
        const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js")
        const { MeshoptDecoder } = await import("three/examples/jsm/libs/meshopt_decoder.module.js")
        const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js")
        if (disposed) return
        const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
        const width = () => el.clientWidth || 600
        const height = () => el.clientHeight || 420
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
        renderer.setSize(width(), height())
        el.appendChild(renderer.domElement)
        const scene = new THREE.Scene()
        scene.background = new THREE.Color(0x20242c)
        scene.add(new THREE.AmbientLight(0xffffff, 1.4))
        const key = new THREE.DirectionalLight(0xffffff, 1.6)
        key.position.set(1.5, 3, 4)
        scene.add(key)
        const back = new THREE.DirectionalLight(0xffffff, 0.8)
        back.position.set(-2, 2, -4)
        scene.add(back)
        scene.add(new THREE.GridHelper(3, 30, 0x888888, 0x444444))
        const camera = new THREE.PerspectiveCamera(35, width() / height(), 0.01, 100)
        camera.position.set(0, 0.8, 2.6)
        const controls = new OrbitControls(camera, renderer.domElement)
        controls.target.set(0, 0.5, 0)
        controls.enableDamping = true
        const loader = new GLTFLoader()
        loader.setMeshoptDecoder(MeshoptDecoder)
        const model = await loader.loadAsync(url)
        if (disposed) { renderer.dispose(); return }
        scene.add(model.scene)
        const box = new THREE.Box3().setFromObject(model.scene)
        const size = box.getSize(new THREE.Vector3())
        const center = box.getCenter(new THREE.Vector3())
        const radius = Math.max(size.x, size.y, size.z, 0.1)
        controls.target.copy(center)
        camera.position.set(center.x, center.y + radius * 0.2, center.z + radius * 2.4)
        controls.update()
        let frame = 0
        const loop = () => { controls.update(); renderer.render(scene, camera); frame = requestAnimationFrame(loop) }
        loop()
        const onResize = () => { camera.aspect = width() / height(); camera.updateProjectionMatrix(); renderer.setSize(width(), height()) }
        window.addEventListener("resize", onResize)
        setState("ready")
        cleanup = () => {
          cancelAnimationFrame(frame)
          window.removeEventListener("resize", onResize)
          controls.dispose()
          scene.traverse((o: MeshLike) => {
            if (o.isMesh) {
              o.geometry.dispose()
              o.material.map?.dispose()
              o.material.dispose()
            }
          })
          renderer.dispose()
          renderer.domElement.remove()
        }
      } catch {
        if (!disposed) setState("error")
      }
    })()
    return () => { disposed = true; cleanup() }
  }, [url])

  return (
    <div className="relative h-[420px] w-full overflow-hidden rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))]" data-viewer={state}>
      <div ref={host} className="h-full w-full" />
      {state === "loading" && <p className="absolute inset-0 grid place-items-center text-sm text-[#9aa7bc]">{t("viewer_loading")}</p>}
      {state === "error" && <p className="absolute inset-0 grid place-items-center px-4 text-center text-sm text-rose-200">{t("viewer_error")}</p>}
      {state === "ready" && <p className="pointer-events-none absolute bottom-2 left-3 text-xs text-[#9aa7bc]">{t("viewer_hint")}</p>}
    </div>
  )
}
