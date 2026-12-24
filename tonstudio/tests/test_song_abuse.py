"""Anfragen, die klein sind, aber viel kosten: Fehlerflut bei ungültigen Elementen, Einlesen neben dem Event-Loop."""
from __future__ import annotations

import asyncio
import json
import threading
import types

import pytest
from pydantic import ValidationError

from conftest import MOD_PREFIX, PROJECT_ID

P = f"{MOD_PREFIX}/projects/{PROJECT_ID}"
N = 2_000


def _pattern(**kw) -> dict:
    return {"patterns": {"a": {"length": 1920, **kw}}}


def _spur(**kw) -> dict:
    return {"tracks": [{"id": "t", **kw}]}


@pytest.mark.parametrize("body", [
    _pattern(notes=[["x"]] * N),
    _pattern(notes=[["a", "b", "c", "d"]] * N),
    _pattern(notes=[[0, 1, 60, 100, {"p": "x", "r": "x", "s": "x"}]] * N),
    _pattern(events=[["x"]] * N),
    _pattern(events=[["a", "cc", "b", "c"]] * N),
    {"patterns": {str(i): {"kind": 1, "grid": {"steps": "x"}} for i in range(N)}},
    {"patterns": {"x" * 65 + str(i): {"length": 1} for i in range(N)}},
    _spur(clips=[{"t_start": "x"}] * N),
    _spur(kind="midi", parts=[{"tick_start": "x"}] * N),
    _spur(inserts=[0] * 64),
    _spur(automation=[[]] * N),
    _spur(automation=[0] * N),
    _spur(sends={str(i): "x" for i in range(N)}),
    {"tracks": [0] * 64},
    {"tracks": [{"id": 1, "gain_db": "x", "pan": "x"}] * 64},
    {"sections": [{"tick_start": "x"}] * 200},
    {"chords": [{"tick": "x"}] * N},
    {"tempo_map": [{"tick": "x"}] * N},
    {"signature_map": [{"tick": "x"}] * N},
], ids=lambda b: json.dumps(b)[:60])
def test_viele_ungueltige_elemente_ergeben_nur_die_fehler_des_ersten(body):
    """Je Fehler baut pydantic ein Objekt: 200.000 kaputte Ereignisse (1,4 MB) kosteten 2,3 GB Speicher."""
    from backend.song_model import SongIn
    with pytest.raises(ValidationError) as e:
        SongIn.model_validate(body)
    assert e.value.error_count() <= 12


def test_jede_liste_im_modell_bricht_beim_ersten_fehler_ab():
    """Damit ein neues Listenfeld die Lücke nicht wieder öffnet. Ausgenommen ist, was beliebige Werte annimmt."""
    from backend.song_model import SongIn
    from backend.song_model_base import _entry_by_entry
    offen, gesehen = [], 0

    def walk(node, where: str, einzeln: bool = False) -> None:
        nonlocal gesehen
        if isinstance(node, dict):
            inhalt = node.get("items_schema") or node.get("values_schema")
            if node.get("type") in ("list", "dict") and inhalt and inhalt.get("type") != "any":
                gesehen += 1
                if not (node.get("fail_fast") or einzeln):
                    offen.append(where)
            pruefer = (node.get("function") or {}).get("function") if node.get("type") == "function-wrap" else None
            for k, v in node.items():
                if k not in ("metadata", "serialization"):      # nur die Prüfung zählt, nicht die Ausgabe
                    walk(v, f"{where}.{k}", k == "schema" and pruefer is _entry_by_entry)
        elif isinstance(node, (list, tuple)):
            for i, v in enumerate(node):
                walk(v, f"{where}.{i}")

    walk(SongIn.__pydantic_core_schema__, "SongIn")
    assert gesehen >= 12 and offen == []


@pytest.mark.parametrize("body,meldung", [
    (_pattern(notes=[[0, 1, 60, 100], ["x"], ["x"]]), "patterns.a.notes.1.0: "),
    (_pattern(notes=[["a", 1, 60, 100]] * 3), "patterns.a.notes.0.0: "),
    (_pattern(events=[[0, "cc", 1, 200]] * 3), "patterns.a.events.0.3: "),
    (_spur(automation=[{"param": "pan", "on": True, "points": [{"tick": 0, "value": 0}]}, 0, 0]), "tracks.0.audio.automation.1: "),
])
def test_meldung_nennt_die_erste_kaputte_stelle(client, auth_headers, body, meldung):
    r = client.post(f"{P}/songs", json=body, headers=auth_headers)
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_song"
    assert r.json()["detail"]["params"]["message"].startswith(meldung), r.json()


def test_json_wird_neben_dem_event_loop_gelesen(monkeypatch):
    """Nur der Event-Loop kann ``weiter`` setzen: Liefe das Einlesen auf ihm, käme es nie an. Geprüft wird der Ort,
    nicht die Dauer (json.loads hält den GIL)."""
    from starlette.requests import Request

    from backend import _http

    async def ablauf() -> tuple[dict, bool]:
        loop, weiter, lief = asyncio.get_running_loop(), threading.Event(), []

        def loads(raw):
            loop.call_soon_threadsafe(weiter.set)
            lief.append(weiter.wait(2))
            return json.loads(raw)

        async def receive():
            return {"type": "http.request", "body": b'{"title": "a"}', "more_body": False}

        monkeypatch.setattr(_http, "json", types.SimpleNamespace(loads=loads))
        body = await _http.song_body(Request({"type": "http", "method": "POST", "headers": []}, receive), ("u", "user"))
        return body, lief[0]

    assert asyncio.run(ablauf()) == ({"title": "a"}, True)
