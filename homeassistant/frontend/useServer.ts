import { useCallback, useEffect, useRef, useState } from "react"
import { serverApi, type HAServer, type Preflight } from "./api"

const TRANSIENT = new Set(["preflight", "downloading", "creating", "booting", "waiting_ip", "waiting_ha", "onboarding"])

export function useServer() {
  const [server, setServer] = useState<HAServer | null>(null)
  const [preflight, setPreflight] = useState<Preflight | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [acting, setActing] = useState(false)
  const timer = useRef<number | null>(null)

  const load = useCallback(async () => {
    try {
      const r = await serverApi.get()
      setServer(r.server)
      return r.server
    } catch (e) {
      setError(String((e as Error)?.message ?? e))
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  // Waehrend eines Laufs alle 3 s nachfragen, sonst Ruhe.
  const running = server !== null && TRANSIENT.has(server.status)
  useEffect(() => {
    if (!running) return
    timer.current = window.setInterval(() => { void load() }, 3000)
    return () => { if (timer.current) window.clearInterval(timer.current) }
  }, [running, load])

  const act = useCallback(async (fn: () => Promise<unknown>) => {
    setActing(true)
    setError(null)
    try { await fn(); await load() }
    catch (e) { setError(String((e as Error)?.message ?? e)) }
    finally { setActing(false) }
  }, [load])

  const check = useCallback(() => act(async () => setPreflight(await serverApi.preflight())), [act])
  const setup = useCallback((activate: boolean) => act(() => serverApi.setup(activate)), [act])
  const power = useCallback((a: "start" | "stop" | "restart") => act(() => serverApi.power(a)), [act])
  const activate = useCallback(() => act(() => serverApi.activate()), [act])
  const remove = useCallback(() => act(() => serverApi.remove()), [act])

  return { server, preflight, loading, error, acting, running, check, setup, power, activate, remove, reload: load }
}
