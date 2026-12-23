"""F2, F6: MIDI-Geräte im echten Browser – Kopfzeile des Servers, Zustände, An- und Abstecken, Uhr.

Das Gerät ist nachgebildet. Bei der Probe der Kopfzeile fragt die Seite dagegen das echte Web MIDI des Browsers.
"""
from __future__ import annotations

import http.server
import threading
from urllib.parse import parse_qs, urlsplit

import pytest
from test_engine_browser import CSP, MODULE, PERMISSIONS, _content, browser, chromium  # noqa: F401 - Fixtures

# Die Prüfseite kommt ohne Bundler aus, deshalb steht hier das Wenige, was die Module von zustand brauchen.
ZUSTAND = b"""export const create = () => (init) => {
  let state = init(); const listeners = new Set()
  return { getState: () => state, subscribe: (l) => { listeners.add(l); return () => listeners.delete(l) },
    setState: (p) => { const old = state; state = { ...state, ...p }; for (const l of listeners) l(state, old) } }
}"""
POLICIES = {"kern": PERMISSIONS, "verboten": f"{PERMISSIONS}, midi=()", "erlaubt": f"{PERMISSIONS}, midi=(self)"}


class _Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/midi":
            found = "text/html", _content("/")[1].replace(b"engine_page", b"midi_page")
        elif url.path == "/midi_page.js":
            found = "text/javascript", (MODULE / "tests" / "midi_page.js").read_bytes()
        elif url.path == "/zustand.js":
            found = "text/javascript", ZUSTAND
        else:
            found = _content(url.path) or ("text/plain", b"")
        body = found[1].replace(b'from "zustand"', b'from "/zustand.js"')
        self.send_response(200 if body else 404)
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Permissions-Policy", POLICIES[parse_qs(url.query).get("policy", ["kern"])[0]])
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


@pytest.fixture
def seite(browser, port):  # noqa: F811
    fehler: list[str] = []

    def oeffnen(policy="kern", host="127.0.0.1", rechte=(), vorab=""):
        context = browser.new_context()
        base = f"http://{host}:{port}"
        if rechte:
            context.grant_permissions(list(rechte), origin=base)
        page = context.new_page()
        page.on("pageerror", lambda e: fehler.append(str(e)))
        if vorab:
            page.add_init_script(vorab)
        page.goto(f"{base}/midi?policy={policy}")
        page.wait_for_function("window.bereit === true")
        page.click("button")
        return page
    yield oeffnen
    assert fehler == []


def test_kopfzeile_des_kerns_sperrt_midi_nicht(seite):
    """``midi`` fehlt in der Kopfzeile. Dann gilt die Vorgabe des Browsers: für die eigene Seite erlaubt.

    Chromium verlangt beide Freigaben, auch ohne SysEx. Ohne MIDI-System (Server, CI) endet der Aufruf erst dort.
    """
    o = {p: seite(p, rechte=["midi", "midi-sysex"]).evaluate("run.echt()") for p in POLICIES}
    print("\n", o)
    assert (o["verboten"]["erlaubt"], o["verboten"]["state"], o["verboten"]["roh"]) == (False, "denied", "SecurityError"), "Gegenprobe"
    assert o["kern"]["erlaubt"] is True and (o["kern"]["roh"], o["kern"]["state"], o["kern"]["broken"]) in [
        ("ok", "ready", False), ("InvalidStateError", "unsupported", True)]
    assert o["kern"] == o["erlaubt"], "midi=(self) in der Kopfzeile änderte nichts"


def test_ohne_erlaubnis_abgelehnt(seite):
    o = seite().evaluate("run.echt()")
    print("\n", o)
    assert (o["vorher"], o["state"], o["roh"]) == ("off", "denied", "NotAllowedError")


def test_ohne_https(seite):
    o = seite(host="studio.test").evaluate("run.echt()")
    print("\n", o)
    assert (o["vorher"], o["state"]) == ("insecure", "insecure")


def test_browser_ohne_web_midi(seite):
    o = seite(vorab="delete Navigator.prototype.requestMIDIAccess").evaluate("run.echt()")
    print("\n", o)
    assert (o["vorher"], o["state"], o["broken"]) == ("unsupported", "unsupported", False)


def test_nachgebildetes_geraet_an_und_abstecken(seite):
    o = seite().evaluate("run.nachgebildet()")
    print("\n", o)
    fremd = "<img src=x onerror=alert(1)>"
    assert o["gefragt"] == {"sysex": False} and (o["dabei"], o["danach"]) == ("asking", "off")
    assert o["listen"] == [["Klavier"], ["Klavier", fremd], [fremd]]
    assert o["got"] == [
        {"type": "on", "pitch": 60, "velocity": 100, "von": "Klavier"}, {"type": "cc", "controller": 1, "value": 64, "von": "Klavier"},
        {"type": "on", "pitch": 36, "velocity": 90, "von": fremd}, {"type": "weg", "von": "a"}, {"type": "weg", "von": "b"}]


@pytest.mark.parametrize(("ersatz", "grenze"), [(False, 3), (True, 25)], ids=["stempel", "ersatzweg"])
def test_uhr(seite, ersatz, grenze):
    o = seite().evaluate(f"run.uhr({str(ersatz).lower()})")
    print("\n", o)
    assert o["schlimmste"] < grenze and abs(o["drift"]) < grenze, "gleichmäßig Gespieltes bleibt gleichmäßig"
    assert -5 < o["hinter"] < 200 and o["steht"], "zu hören war es um die Ausgabeverzögerung vor currentTime"
