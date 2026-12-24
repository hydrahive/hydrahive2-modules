// Ersatz für das, was sonst der Kern und Vite liefern: zustand, Anmeldung und der Zugang zum Server.
export function create(init) {
  const make = (build) => {
    let state; const hears = new Set()
    const getState = () => state
    const setState = (part, replace) => {
      const next = typeof part === "function" ? part(state) : part
      if (Object.is(next, state)) return
      const before = state; state = replace ? next : { ...state, ...next }
      for (const f of [...hears]) f(state, before)
    }
    const store = Object.assign((pick = (s) => s) => pick(state), { getState, setState, getInitialState: () => state, subscribe: (f) => { hears.add(f); return () => hears.delete(f) } })
    state = build(setState, getState, store); return store
  }
  return init ? make(init) : make
}
export const useAuthStore = create(() => ({ token: "geheim", username: "till" }))
const frage = async (method, path, body) => {
  const r = await fetch(`/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: "Bearer geheim" }, body: body && JSON.stringify(body) })
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status })
  return r.json()
}
export const api = { get: (p) => frage("GET", p), post: (p, b) => frage("POST", p, b), put: (p, b) => frage("PUT", p, b), delete: (p) => frage("DELETE", p) }
