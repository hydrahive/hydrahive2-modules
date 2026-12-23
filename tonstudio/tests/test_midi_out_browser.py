"""F5: MIDI-Ausgang mit Clock im echten Browser – Zeitstempel am nachgebildeten Gerät gegen die geplanten Zeiten."""
from __future__ import annotations

import http.server
import threading

import pytest
from test_engine_browser import CSP, MODULE, PERMISSIONS, _content, browser, chromium  # noqa: F401 - Fixtures
from test_midi_browser import ZUSTAND

# Der Ausgang braucht vom Song-Speicher nur den offenen Song.
STORE = b'import { create } from "/zustand.js"\nexport const useStudio = create()(() => ({ song: null }))'


class _Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/midi_out":
            found = "text/html", _content("/")[1].replace(b"engine_page", b"midi_out_page")
        elif path == "/midi_out_page.js":
            found = "text/javascript", (MODULE / "tests" / "midi_out_page.js").read_bytes()
        elif path == "/zustand.js":
            found = "text/javascript", ZUSTAND
        elif path == "/frontend/studio/store":
            found = "text/javascript", STORE
        else:
            found = _content(self.path) or ("text/plain", b"")
        body = found[1]
        if found[0] == "text/javascript":
            body = body.replace(b'from "zustand"', b'from "/zustand.js"')
        self.send_response(200 if body else 404)
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Permissions-Policy", PERMISSIONS)
        self.send_header("Content-Type", found[0])
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


@pytest.fixture
def seite(browser):  # noqa: F811
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    fehler: list[str] = []
    page = browser.new_page()
    page.on("pageerror", lambda e: fehler.append(str(e)))
    page.goto(f"http://127.0.0.1:{server.server_address[1]}/midi_out")
    page.wait_for_function("window.bereit === true")
    page.click("button")
    yield page
    page.close()
    server.shutdown()
    server.server_close()
    assert fehler == []


def test_noten_und_clock_sind_zeitgenau(seite):
    o = seite.evaluate("run.messung(20)")
    print("\n", o)
    assert (o["noten"]["anzahl"], o["schlaege"]["anzahl"]) == (o["sollNoten"], o["sollSchlaege"]), "keiner fehlt, keiner doppelt"
    for was in ("noten", "schlaege"):
        assert o[was]["groesste"] < 5 and abs(o[was]["drift"]) < 3, was
    assert abs(o["zueinander"]) < 1, "Noten und Clock laufen nicht auseinander"
    assert o["vorsprung"] > 0, "alles ist gesendet, bevor es klingen soll"
    assert (o["start"], o["stopp"]) == (1, [0xFC])


def test_geraet_und_studio_klingen_gleichzeitig_und_stopp_gilt(seite):
    o = seite.evaluate("run.gleichzeitig()")
    print("\n", o)
    assert len(o["ab"]) == 2 and max(map(abs, o["ab"])) < 15
    assert o["nachStopp"] == o["spaeter"]
    assert any(123 in b for b in o["letzte"])
