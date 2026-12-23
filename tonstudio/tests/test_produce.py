"""Produzieren (Paket G): Vorlage, Auftrag, Ablehnungen. Der Anbieter wird nie echt aufgerufen."""
from __future__ import annotations

import asyncio
import base64
import io
import json
import math
import struct
import time
import wave

import pytest

from conftest import MOD_PREFIX, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
SONG = "a" * 32


def _wav(seconds: float = 4.0) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
        w.writeframes(b"".join(struct.pack("<h", int(9000 * math.sin(i / 3))) for i in range(int(seconds * 8000))))
    return out.getvalue()


def _template(client, headers, data: bytes | None = None):
    return client.post(f"{P}/produce/template", files={"file": ("Lied.wav", _wav() if data is None else data, "audio/wav")},
                       headers=headers)


@pytest.fixture
def anbieter(monkeypatch):
    """Nachgebildeter Anbieter: ``antwort`` ist Audio oder ein Fehler."""
    from backend import produce
    from backend.providers import _base, openrouter
    state = {"calls": [], "antwort": None, "warten": 0.0}

    async def live():
        return [{"id": "google/lyria-4", "name": "Lyria 4", "pricing": {"request": "0.1"}},
                {"id": "google/lyria-3-pro-preview", "name": "Lyria 3"}]

    async def arrange(self, model_id, prompt, mp3):
        state["calls"].append((model_id, prompt, mp3))
        await asyncio.sleep(state["warten"])
        if isinstance(state["antwort"], Exception):
            raise state["antwort"]
        return _base.MusicResult(audio=state["antwort"] or mp3, ext="mp3", text="Plan", prompt=prompt)
    monkeypatch.setattr(openrouter, "_live_audio_models", live)
    monkeypatch.setattr(openrouter.OpenRouterBackend, "arrange", arrange)
    produce._jobs.clear()
    yield state
    produce._jobs.clear()


def _order(client, headers, rel, job="1" * 32, **more):
    return client.post(f"{P}/produce", headers=headers, json={
        "job_id": job, "model": "google/lyria-4", "prompt": "Rock", "template_rel": rel, "song_id": SONG, "name": "Rock", **more})


def _fertig(client, headers):
    for _ in range(200):
        jobs = client.get(f"{P}/produce", headers=headers).json()
        if all(j["state"] != "running" for j in jobs):
            return jobs
        time.sleep(0.02)
    raise AssertionError("läuft immer noch")


def test_vorlage_wird_mp3_und_auftrag_liefert_einen_clip(client, auth_headers, ws, anbieter):
    v = _template(client, auth_headers)
    assert v.status_code == 200, v.text
    rel = v.json()["source_rel"]
    assert rel.endswith(".mp3") and 3.9 < v.json()["duration"] < 4.2
    assert _order(client, auth_headers, rel, from_s=1.5).json()["state"] == "running"
    [job] = _fertig(client, auth_headers)
    assert job["state"] == "done" and job["from_s"] == 1.5 and job["song_id"] == SONG
    assert anbieter["calls"] == [("google/lyria-4", "Rock", (ws / rel).read_bytes())]
    meta = json.loads((ws / job["result"]["source_rel"]).with_suffix(".json").read_text("utf-8"))
    assert meta["origin"] == "generated" and meta["template_rel"] == rel and meta["price_note"] == "0,10 $ je Anfrage"


def test_dieselbe_bestellung_kostet_nur_einmal(client, auth_headers, anbieter):
    rel = _template(client, auth_headers).json()["source_rel"]
    anbieter["warten"] = 0.1
    assert [_order(client, auth_headers, rel).status_code for _ in range(3)] == [200] * 3
    _fertig(client, auth_headers)
    _order(client, auth_headers, rel)
    assert len(anbieter["calls"]) == 1


def test_hoechstens_vier_gleichzeitig(client, auth_headers, anbieter):
    rel = _template(client, auth_headers).json()["source_rel"]
    anbieter["warten"] = 0.5
    assert [_order(client, auth_headers, rel, job=f"{i:032x}").status_code for i in range(5)] == [200] * 4 + [409]
    _fertig(client, auth_headers)


@pytest.mark.parametrize("daten", [_wav(1.0), b"#EXTM3U\nfile:///etc/passwd\n", b""])
def test_zu_kurze_oder_falsche_vorlage(client, auth_headers, ws, daten):
    assert _template(client, auth_headers, daten).status_code == 400
    clips = ws / "tonstudio" / "clips"
    assert not clips.is_dir() or not list(clips.glob("*.mp3"))


def test_nur_vorlagen_gehen_hinaus(client, auth_headers, other_headers, ws, anbieter):
    (ws / "geheim.mp3").write_bytes(b"x")
    eigen = client.post(f"{P}/library/upload", files={"file": ("a.wav", _wav(), "audio/wav")}, headers=auth_headers).json()
    for rel in ("geheim.mp3", "../../geheim.mp3", eigen["source_rel"]):
        assert _order(client, auth_headers, rel).status_code == 404
    rel = _template(client, auth_headers).json()["source_rel"]
    assert _order(client, other_headers, rel).status_code == 404
    assert client.get(f"{P}/produce", headers=other_headers).status_code == 404
    assert _template(client, other_headers).status_code == 404 and anbieter["calls"] == []


def test_ablehnung_und_unerwarteter_fehler_stehen_am_auftrag(client, auth_headers, anbieter):
    from backend.providers import ProviderError
    rel = _template(client, auth_headers).json()["source_rel"]
    for i, (fehler, code) in enumerate(((ProviderError("x", "recitation"), "recitation"), (RuntimeError("geheim"), "failed"))):
        anbieter["antwort"] = fehler
        _order(client, auth_headers, rel, job=f"{i:032x}")
        job = _fertig(client, auth_headers)[0]
        assert (job["state"], job["code"], "geheim" in job["message"]) == ("error", code, False)
    _order(client, auth_headers, rel, job="f" * 32, model="google/lyria-3-pro-preview")
    assert "keine Vorlage" in _fertig(client, auth_headers)[0]["message"]


# ── Adapter ────────────────────────────────────────────────────────────────────

class _Antwort:
    def __init__(self, status, body):
        self.status_code, self.body = status, body

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def aread(self):
        return self.body

    async def aiter_bytes(self):
        yield self.body


@pytest.fixture
def http(monkeypatch):
    from backend.providers import openrouter
    seen: dict = {"n": 0}

    def install(body, status=200):
        class Client(_Antwort):
            def stream(self, method, url, headers=None, json=None):
                seen.update(json=json, n=seen["n"] + 1)
                return self
        monkeypatch.setattr(openrouter.httpx, "AsyncClient", lambda **kw: Client(status, body))
        monkeypatch.setattr(openrouter, "openrouter_key", lambda: "sk-test")
        return seen
    return install


def _arrange():
    from backend.providers.openrouter import OpenRouterBackend
    return asyncio.run(OpenRouterBackend().arrange("google/lyria-4", "Rock", b"vorlage"))


def test_vorlage_geht_als_audio_mit(http):
    b64 = base64.b64encode(b"fertig").decode()
    seen = http(b'data: {"choices":[{"delta":{"audio":{"data":"' + b64.encode() + b'"}}}]}\n\ndata: [DONE]\n\n')
    assert _arrange().audio == b"fertig"
    text, audio = seen["json"]["messages"][0]["content"]
    assert text == {"type": "text", "text": "Rock"}
    assert audio["input_audio"] == {"data": base64.b64encode(b"vorlage").decode(), "format": "mp3"}


@pytest.mark.parametrize("status,body,code", [
    (200, b'data: {"choices":[{"finish_reason":"error","native_finish_reason":"RECITATION"}]}\n\ndata: [DONE]\n\n', "recitation"),
    (400, b'{"error":{"code":"prohibited_content"}}', "prohibited"),
    (402, b'{"error":"credits"}', "credit"),
    (200, b'data: {"choices":[{"finish_reason":"stop","native_finish_reason":"STOP"}]}\n\ndata: [DONE]\n\n', "empty")])
def test_ablehnungen_haben_einen_code_und_werden_nicht_wiederholt(http, status, body, code):
    from backend.providers import ProviderError
    seen = http(body, status)
    with pytest.raises(ProviderError) as e:
        _arrange()
    assert e.value.code == code and seen["n"] == 1
