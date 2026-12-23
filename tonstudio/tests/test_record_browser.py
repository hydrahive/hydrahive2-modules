"""F3: Wie genau landet Gespieltes auf dem Schlag, den man dabei hört? Mit echtem Klangmotor, Ablaufplaner und Uhr."""
from __future__ import annotations

import http.server
import threading

import pytest
from test_engine_browser import CSP, MODULE, PERMISSIONS, _content, browser, chromium, seite  # noqa: F401 - Fixtures

# Die Prüfseite kommt ohne Bundler aus. Was das Studio vom Kern und von zustand braucht, steht deshalb hier.
STUBS = {
    "zustand": b"""export const create = (now) => { const make = (init) => {
  let state; const listeners = new Set(), get = () => state
  const set = (p) => { const old = state; state = { ...state, ...(typeof p === "function" ? p(state) : p) }; for (const l of [...listeners]) l(state, old) }
  const store = (pick) => pick(state)
  state = init(set, get)
  return Object.assign(store, { getState: get, setState: set, subscribe: (l) => { listeners.add(l); return () => listeners.delete(l) } })
}; return now ? make(now) : make }""",
    "@/shared/api-client": b"export const api = { get: async () => [], post: async () => ({}), put: async (_, song) => song }",
    "@/features/auth/useAuthStore": b"export const useAuthStore = { getState: () => ({ username: 'a', token: 'x' }) }",
}


class _Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?")[0] if self.path.startswith("/api/") else self.path
        stub = next((body for name, body in STUBS.items() if path == f"/stub/{name}.js"), None)
        if stub:
            found = "text/javascript", stub
        elif path == "/record":
            found = "text/html", _content("/")[1].replace(b"engine_page", b"record_page")
        elif path == "/record_page.js":
            found = "text/javascript", (MODULE / "tests" / "record_page.js").read_bytes()
        elif path.startswith("/api/modules/tonstudio/soundfonts/"):
            found = _content("/gm.sf3")
        else:
            found = _content(path) or ("text/plain", b"")
        body = found[1]
        if found[0] == "text/javascript" and "/vendor/" not in path:
            for name in STUBS:
                body = body.replace(f'from "{name}"'.encode(), f'from "/stub/{name}.js"'.encode())
        self.send_response(200 if body else 404)
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Permissions-Policy", PERMISSIONS)
        self.send_header("Content-Type", found[0])
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


@pytest.fixture(scope="module")
def port():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_address[1]
    server.shutdown()
    server.server_close()


GERADE = [{"tick": 0, "bpm": 120}]
GRENZE_MS = 5


def _tippen(seite, **was) -> dict:  # noqa: F811
    o = seite(path="record").evaluate("(o) => run.tippen(o)", was)
    assert o["fehler"] is None and o["dabei"] == "recording"
    assert o["schritte"] == [0, "record"], "während der Aufnahme bleibt der Song, danach ist es ein Schritt"
    assert o["laut"] > 0.01, "Gespieltes ist sofort zu hören"
    return o


def _daneben(o: dict, soll: list[tuple[int, float]], was: str) -> None:
    """``soll``: Tick und Ticks je Millisekunde an dieser Stelle"""
    ist = [n[0] for n in o["noten"]]
    assert len(ist) == len(soll), ist
    ticks = [a - b for a, (b, _) in zip(ist, soll, strict=True)]
    ms = [t / je for t, (_, je) in zip(ticks, soll, strict=True)]
    print(f"\n{was}: {len(ist)} Noten, größte Abweichung {max(map(abs, ms)):.2f} ms ({max(map(abs, ticks))} Ticks), "
          f"Mittel {sum(ms) / len(ms):+.2f} ms, Ausgabe {o['latenz']} ms verzögert")
    assert max(map(abs, ms)) <= GRENZE_MS


def test_auf_dem_schlag(seite):  # noqa: F811
    o = _tippen(seite, tempo=GERADE, schlaege=[0.5 + i * 0.25 for i in range(24)])
    _daneben(o, [(480 + i * 240, 0.96) for i in range(24)], "120 BPM, Achtel")


def test_ueber_tempowechsel_und_rampe(seite):  # noqa: F811
    import math
    tempo = [{"tick": 0, "bpm": 120}, {"tick": 1920, "bpm": 60, "ramp": True}, {"tick": 5760, "bpm": 180}]
    # Rampe von 60 auf 180 über acht Viertel: bis zum k-ten 4·ln(1 + k/4) Sekunden
    schlaege = [i * 0.5 for i in range(1, 4)] + [2 + 4 * math.log1p(k / 4) for k in range(8)] + [2 + 4 * math.log(3) + k / 3 for k in range(4)]
    soll = [(i * 480, 0.96) for i in range(1, 4)] + [(1920 + k * 480, 0.48 * (1 + k / 4)) for k in range(8)] + [(5760 + k * 480, 1.44) for k in range(4)]
    _daneben(_tippen(seite, tempo=tempo, schlaege=schlaege), soll, "Tempowechsel und Rampe")


def test_ueber_loop_spruenge(seite):  # noqa: F811
    """Loop von zwei Sekunden, in jeder Runde andere Achtel. Fertige Runden klingen dabei schon mit."""
    stellen = [0.25, 1.0, 1.75, 2.5, 3.25, 4.75, 5.5, 6.0, 7.5]
    o = _tippen(seite, tempo=GERADE, loop={"from": 0, "to": 1920}, schlaege=stellen)
    _daneben(o, sorted((round((s % 2) * 960), 0.96) for s in stellen), "Loop, vier Runden")


def test_ausgleich(seite):  # noqa: F811
    o = _tippen(seite, tempo=GERADE, schlaege=[0.5 + i * 0.5 for i in range(6)], spaet=80, options={"delayMs": 80})
    _daneben(o, [(480 + i * 480, 0.96) for i in range(6)], "80 ms zu spät, 80 ms Ausgleich")
