"""A2, A3: Der Klangmotor im echten Browser – jede Spur einzeln, auch mit 20 Spuren, und der Speicherbedarf.

Geladen werden die echten Dateien aus ``frontend/engine``; Node entfernt nur die Typen, ein Bundler ist nicht nötig.
Ohne Netz, mit den Sicherheits-Kopfzeilen des Servers. Fehlt Playwright, Chromium oder Node ≥ 22.13, wird übersprungen.
"""
from __future__ import annotations

import contextlib
import http.server
import shutil
import subprocess
import threading
from pathlib import Path

import pytest

MODULE = Path(__file__).resolve().parents[1]
FRONTEND = MODULE / "frontend"

# Wortgleich aus hydrahive2/installer/modules/60-nginx.sh
CSP = (
    "default-src 'self'; img-src 'self' data: blob: https://assets.coingecko.com https://coin-images.coingecko.com "
    "https://images.cryptocompare.com https://resources.cryptocompare.com https://www.cryptocompare.com; "
    "style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self' wss:; "
    "font-src 'self' data:; media-src 'self' blob:; object-src 'none'; frame-src 'self' https://*:8444; "
    "frame-ancestors 'self'; base-uri 'self'; form-action 'self';")
PERMISSIONS = "geolocation=(), microphone=(self), camera=(), payment=()"

STILL = 0.001          # -60 dB
_STRIP = "process.stdout.write(require('module').stripTypeScriptTypes(require('fs').readFileSync(0, 'utf8')))"


def _strip_types(source: str) -> str:
    return subprocess.run(["node", "--no-warnings", "-e", _STRIP], input=source, capture_output=True, text=True,
                          check=True, timeout=30).stdout


def _content(path: str) -> tuple[str, bytes] | None:
    """Antwort zu einem Pfad. ``…?url`` liefert wie Vite die Adresse, ein Import ohne Endung die .ts-Datei."""
    if path == "/":
        return "text/html", b'<!doctype html><meta charset="utf-8"><button>Ton an</button>' \
                            b'<script type="module" src="/engine_page.js"></script>'
    if path in ("/playback", "/transport", "/live", "/load", "/click", "/freeze", "/pads", "/mix", "/effects", "/dynamics", "/automation", "/loudness", "/clips", "/mic", "/stems", "/compare"):
        return "text/html", _content("/")[1].replace(b"engine_page", path[1:].encode() + b"_page")
    if path in ("/engine_page.js", "/playback_page.js", "/transport_page.js", "/live_page.js",
                "/load_page.js", "/mic_page.js", "/click_page.js", "/freeze_page.js", "/pads_page.js", "/mix_page.js", "/effects_page.js", "/dynamics_page.js", "/automation_page.js", "/loudness_page.js", "/clips_page.js", "/stems_page.js", "/compare_page.js", "/audio_tools.js", "/recorder.js"):
        return "text/javascript", (MODULE / "tests" / path[1:]).read_bytes()
    if path == "/gm.sf3":
        return "application/octet-stream", (MODULE / "backend" / "assets" / "FluidR3Mono_GM.sf3").read_bytes()
    if not path.startswith("/frontend/"):
        return None
    if "?url" in path:
        return "text/javascript", f'export default "{path.split("?")[0]}"'.encode()
    file = (FRONTEND / path.removeprefix("/frontend/")).resolve()
    if not file.is_relative_to(FRONTEND):
        return None
    if file.suffix == ".js" and file.is_file():
        return "text/javascript", file.read_bytes()
    source = file if file.suffix == ".ts" else file.with_name(file.name + ".ts")
    return ("text/javascript", _strip_types(source.read_text("utf-8")).encode()) if source.is_file() else None


class _Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        found = _content(self.path)
        self.send_response(200 if found else 404)
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Permissions-Policy", PERMISSIONS)
        self.send_header("Content-Type", found[0] if found else "text/plain")
        self.send_header("Content-Length", str(len(found[1]) if found else 0))
        self.end_headers()
        if found:
            with contextlib.suppress(ConnectionError):      # Seite wurde mitten im Laden geschlossen
                self.wfile.write(found[1])

    def log_message(self, *args):
        pass


@pytest.fixture(scope="module")
def port():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_address[1]
    server.shutdown()
    server.server_close()


@pytest.fixture(scope="module")
def chromium():
    sync_api = pytest.importorskip("playwright.sync_api", reason="Python-Paket playwright fehlt")
    if not shutil.which("node"):
        pytest.skip("Node fehlt")
    try:
        _strip_types("const a: number = 1")
    except subprocess.CalledProcessError:
        pytest.skip("Node ist zu alt (stripTypeScriptTypes fehlt)")
    with sync_api.sync_playwright() as pw:
        try:
            pw.chromium.launch().close()
        except Exception as exc:  # noqa: BLE001 - Chromium fehlt oder startet nicht
            pytest.skip(f"Chromium startet nicht ({exc.__class__.__name__})")
        yield pw.chromium


@pytest.fixture
def browser(chromium):
    b = chromium.launch(args=[
        "--host-resolver-rules=MAP studio.test 127.0.0.1", "--autoplay-policy=document-user-activation-required"])
    yield b
    b.close()


@pytest.fixture
def seite(browser, port):
    """Öffnet die Prüfseite. Jeder Fehler auf der Seite und jeder Zugriff nach außen lässt den Test scheitern."""
    problems: list[str] = []

    def oeffnen(host="127.0.0.1", path=""):
        page = browser.new_page()
        page.set_default_timeout(60_000)
        base = f"http://{host}:{port}/"
        page.on("pageerror", lambda e: problems.append(str(e)))
        page.on("console", lambda m: problems.append(m.text) if m.type == "error" and "favicon" not in m.location.get(
            "url", "") else None)
        page.on("request", lambda r: None if r.url.startswith((base, "blob:", "data:")) else problems.append(r.url))
        page.goto(base + path)
        page.wait_for_function("window.bereit === true")
        page.click("button")
        return page
    yield oeffnen
    assert problems == []


def _pruefe_getrennt(matrix: list[list[float]]) -> None:
    for i, row in enumerate(matrix):
        assert row[i] > 0.02, f"Spur {i} klingt nicht: {row[i]}"
        others = [v for j, v in enumerate(row) if j != i]
        assert max(others) < STILL, f"Spur {i} ist auch auf anderen Kanalzügen zu hören: {max(others)}"


def test_note_klingt_nur_auf_ihrer_spur(seite):
    matrix = seite().evaluate("run.getrennt(3)")
    print("\nPegel je Spur:", [[round(v, 4) for v in row] for row in matrix])
    _pruefe_getrennt(matrix)


def test_20_spuren_klingen_getrennt(seite):
    matrix = seite().evaluate("run.getrennt(20)")
    own = [row[i] for i, row in enumerate(matrix)]
    print(f"\n20 Spuren: eigene {min(own):.4f}–{max(own):.4f}, größter fremder Pegel "
          f"{max(v for i, row in enumerate(matrix) for j, v in enumerate(row) if i != j):.6f}")
    assert len(matrix) == 20
    _pruefe_getrennt(matrix)


def test_stumm_solo_und_lautstaerke(seite):
    o = seite().evaluate("run.mischen()")
    print("\n", o)
    assert min(o["offen"].values()) > 0.02
    assert o["aStumm"]["a"] < STILL < 0.02 < o["aStumm"]["b"]
    assert o["bSolo"]["a"] < STILL < 0.02 < o["bSolo"]["b"]
    assert o["aLeiser"]["a"] / o["offen"]["a"] == pytest.approx(10 ** (-12 / 20), rel=0.1)
    assert o["haelt"] > 0.01 and o["haeltStumm"] < STILL and o["haeltWieder"] > 0.01, "wirkt im klingenden Ton"
    assert o["losgelassen"] < STILL, "nach dem Loslassen hängt keine Note"


def test_aendern_der_spurliste_stoert_klingende_nachbarn_nicht(seite):
    o = seite().evaluate("run.nachbarn()")
    print("\n", o)
    assert o["t17"] > 0.01 and o["t2"] > 0.01
    assert o["neuStill"] < STILL and o["weg"] == 0
    for eigen, fremd in o["danach"]:
        assert eigen > 0.02 and fremd < STILL, "danach spielt jede Spur weiter nur auf ihrem Kanalzug"


def test_zwei_schlagzeuge_und_melodie_auf_kanal_10(seite):
    o = seite().evaluate("run.schlagzeug()")
    print("\nSpektrum-Schwerpunkt in Hz:", o)
    for name in ("d1", "d2", "d2danach"):
        assert o[name] > 3000, f"{name} klingt nicht nach Hi-Hat"
    for name in ("klavier", "t14", "d2alsKlavier"):
        assert o[name] < 1500, f"{name} klingt nicht nach Klavier"


def test_panik_macht_auch_geplante_noten_still(seite):
    o = seite().evaluate("run.panik()")
    print("\n", o)
    assert o["vorher"] > 0.01 and o["nachher"] < STILL and o["wieder"] > 0.01
    assert o["zuFrueh"] < STILL and o["geplant"] > 0.01, "Note mit Zeitangabe kommt erst zu ihrer Zeit"


def test_eigene_klangbank_neben_der_mitgelieferten(seite):
    o = seite().evaluate("run.baenke()")
    print("\nPegel nach 1,7 s zu Pegel nach 0,2 s:", o)
    assert o["gm"] < 0.5 < 0.8 < o["eigen"], "Klavier klingt aus, der Sägezahn der eigenen Bank hält"
    assert o["fehler"] == "soundfont_unavailable"
    assert o["gmDanach"] > 0.02 and o["eigenDanach"] > 0.8, "fehlende Bank stört die übrigen Spuren nicht"


def test_spaeter_geladene_klangbank_aendert_kein_instrument(seite):
    assert seite().evaluate("run.bankSpaeter()") > 0.7, "Orgel ist zum Klavier geworden"


def test_fehlt_die_einzige_klangbank_spielt_der_ersatzklang(seite):
    o = seite().evaluate("run.ersatzklang()")
    assert o["code"] == "soundfont_unavailable" and o["pegel"] > 0.02


def test_ohne_https_gibt_es_einen_eigenen_fehlercode(seite):
    assert seite("studio.test").evaluate("run.code()") == "insecure_context"
    assert seite().evaluate("run.code()") is None


def test_ohne_klick_gibt_es_einen_eigenen_fehlercode(browser, port):
    page = browser.new_page()
    with page.expect_console_message(lambda m: m.text.startswith("code: "), timeout=30_000) as message:
        page.goto(f"http://127.0.0.1:{port}/#ohne-klick")
    assert message.value.text == "code: audio_blocked"


def _renderer_mb(browser) -> tuple[int, int]:
    """Größter Renderer-Prozess dieses Browsers in MB: eigener Speicher jetzt (PSS) und Spitze (RSS) seit Start."""
    session = browser.new_browser_cdp_session()
    pids = [p["id"] for p in session.send("SystemInfo.getProcessInfo")["processInfo"] if p["type"] == "renderer"]
    session.detach()

    def kb(pid, file, key):
        lines = Path(f"/proc/{pid}/{file}").read_text().splitlines()
        return next(int(line.split()[1]) for line in lines if line.startswith(key))
    return max((round(kb(p, "smaps_rollup", "Pss:") / 1024), round(kb(p, "status", "VmHWM:") / 1024)) for p in pids)


@pytest.mark.skipif(not Path("/proc/self/smaps_rollup").exists(), reason="braucht Linux /proc")
@pytest.mark.parametrize("n", [1, 2, 4])
def test_speicher_je_synth_instanz(browser, seite, n):
    page = seite()
    leer, _ = _renderer_mb(browser)
    o = page.evaluate(f"run.instanzen({n})")
    page.wait_for_timeout(1500)
    voll, spitze = _renderer_mb(browser)
    print(f"\n{n} Instanz(en): leer {leer} MB, danach {voll} MB, Spitze {spitze} MB, Start {o['ms']} ms, "
          f"Pegel letzte Spur {o['pegel']:.4f}")
    assert o["pegel"] > 0.02
    assert voll - leer < 150 + 100 * n, "Speicherbedarf deutlich gewachsen (12/2026: 124, 157–180, 282 MB)"
