"""Fake-ComfyUI für Tests: ein kleiner HTTP-Server auf 127.0.0.1 (freier Port, eigener Thread), kein echtes Netz.

Spricht genau die Wege, die `comfyui_backend.py` benutzt: /object_info, /upload/image, /prompt, /history, /queue, /view,
/interrupt. Alle Aufrufe werden mitgeschrieben (`calls`), damit Tests sehen, was das Modul getan hat.
"""
from __future__ import annotations

import http.server
import json
import threading
from urllib.parse import parse_qs, urlsplit

CKPT = "hunyuan_3d_v2.1.safetensors"


class FakeComfy:
    def __init__(self, glb: bytes, *, checkpoints=(CKPT,), polls_until_done: int = 2) -> None:
        self.glb = glb
        self.checkpoints = list(checkpoints)
        self.polls_until_done = polls_until_done
        self.calls: list[tuple[str, str]] = []
        self.prompts: list[dict] = []
        self.uploads: list[dict] = []
        self.interrupts: list[dict] = []
        self.deleted: list[list[str]] = []
        self.history_polls = 0
        self.state = "idle"                       # idle | error | no_glb | forget
        self.output_key = "3d"
        self.output_item: dict | None = None      # überschreibt den Ausgabe-Eintrag (für Sicherheitstests)
        self.view_body: bytes | None = None
        self.view_query: dict = {}
        self.running: list[str] = []
        self.pending: list[str] = []
        self._server: http.server.ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None

    # -- Server --
    def start(self) -> str:
        fake = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):          # still
                pass

            def _send(self, status: int, body: bytes, kind: str = "application/json") -> None:
                self.send_response(status)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _json(self, status: int, data) -> None:
                self._send(status, json.dumps(data).encode())

            def _body(self) -> bytes:
                return self.rfile.read(int(self.headers.get("Content-Length") or 0))

            def do_GET(self):
                url = urlsplit(self.path)
                fake.calls.append(("GET", url.path))
                if url.path == "/object_info/ImageOnlyCheckpointLoader":
                    self._json(200, {"ImageOnlyCheckpointLoader": {"input": {"required": {"ckpt_name": [fake.checkpoints]}}}})
                elif url.path.startswith("/history/"):
                    self._json(200, fake.history(url.path.rsplit("/", 1)[1]))
                elif url.path == "/queue":
                    self._json(200, {"queue_running": [[0, p, {}, {}, []] for p in fake.running],
                                     "queue_pending": [[1, p, {}, {}, []] for p in fake.pending]})
                elif url.path == "/view":
                    fake.view_query = {k: v[0] for k, v in parse_qs(url.query).items()}
                    self._send(200, fake.view_body if fake.view_body is not None else fake.glb, "model/gltf-binary")
                else:
                    self._json(404, {"error": "nicht gefunden"})

            def do_POST(self):
                url = urlsplit(self.path)
                fake.calls.append(("POST", url.path))
                raw = self._body()
                if url.path == "/upload/image":
                    fake.uploads.append({"type": self.headers.get("Content-Type", ""), "size": len(raw), "raw": raw})
                    self._json(200, {"name": "bild3d-upload.png", "subfolder": "", "type": "input"})
                elif url.path == "/prompt":
                    data = json.loads(raw)
                    fake.prompts.append(data)
                    pid = f"p{len(fake.prompts)}"
                    fake.running.append(pid)
                    self._json(200, {"prompt_id": pid, "number": 1})
                elif url.path == "/interrupt":
                    fake.interrupts.append(json.loads(raw or b"{}"))
                    self._json(200, {})
                elif url.path == "/queue":
                    fake.deleted.append(json.loads(raw).get("delete", []))
                    self._json(200, {})
                else:
                    self._json(404, {"error": "nicht gefunden"})

        self._server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        return f"http://127.0.0.1:{self._server.server_address[1]}"

    def stop(self) -> None:
        if self._server is not None:
            self._server.shutdown()
            self._server.server_close()
            self._server = None

    # -- Verhalten --
    def history(self, pid: str) -> dict:
        if self.state == "forget" or not pid.startswith("p"):
            return {}
        self.history_polls += 1
        if self.state == "error":
            self.running = [p for p in self.running if p != pid]
            return {pid: {"status": {"status_str": "error", "completed": False, "messages": []}, "outputs": {}}}
        if self.history_polls < self.polls_until_done:
            return {}
        self.running = [p for p in self.running if p != pid]
        if self.state == "no_glb":
            return {pid: {"status": {"status_str": "success", "completed": True}, "outputs": {}}}
        item = self.output_item or {"filename": f"bild3d_{pid}_00001_.glb", "subfolder": "bild3d", "type": "output"}
        return {pid: {"status": {"status_str": "success", "completed": True}, "outputs": {"10": {self.output_key: [item]}}}}
