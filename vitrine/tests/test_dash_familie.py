"""Familie Etappe 2a (W2): Bereich „Familie“ der Statuszentrale – Quelle über das geladene Modul, nur erlaubte Felder, sonst None."""
from __future__ import annotations

import sys
import types

from backend import dash_data as dd
from backend import dash_familie as df


def _fake_module(monkeypatch, result):
    """Gefälschtes, vom Kern-Loader registiertes Modul `hhmod_familie` mit Untermodul `wall`."""
    mod = types.ModuleType(df.MODULE)
    wall = types.ModuleType(f"{df.MODULE}.wall")
    wall.wall_today = (lambda: result) if not isinstance(result, Exception) else (lambda: (_ for _ in ()).throw(result))
    mod.wall = wall
    monkeypatch.setitem(sys.modules, df.MODULE, mod)
    monkeypatch.setitem(sys.modules, f"{df.MODULE}.wall", wall)


def test_modul_nicht_geladen_bereich_none(monkeypatch):
    monkeypatch.delitem(sys.modules, df.MODULE, raising=False)
    assert df.familie() is None


def test_kernloader_name_ist_hhmod_familie():
    """Der Name, unter dem der Loader Familie registriert (loader.py: `\"hhmod_\" + mid`)."""
    assert df.MODULE == "hhmod_" + "familie"


def test_nur_erlaubte_felder_auch_wenn_die_quelle_mehr_liefert(monkeypatch):
    _fake_module(monkeypatch, {
        "today": [{"all_day": False, "time": "10:00", "title": "Augenarzt", "colors": ["#ff8800", "kein-hex"],
                   "location": "Praxis", "note": "Karte", "calendar": "Arzt", "persons": [{"name": "Oma"}], "id": 7}],
        "tomorrow": [{"all_day": True, "time": "09:00", "title": "Ferien", "colors": []}],
        "more": {"today": 0, "tomorrow": 3}, "timezone": "Europe/Berlin", "secret": "x"})
    r = df.familie()
    assert set(r) == {"today", "tomorrow", "more"}
    assert r["today"] == [{"all_day": False, "time": "10:00", "title": "Augenarzt", "colors": ["#ff8800"]}]
    assert r["tomorrow"] == [{"all_day": True, "time": None, "title": "Ferien", "colors": []}]       # ganztägig: keine Uhrzeit
    assert r["more"] == {"today": 0, "tomorrow": 3}
    text = repr(r)
    for nope in ("Praxis", "Karte", "Arzt\"", "Oma", "Europe/Berlin", "secret", "'id'"):
        assert nope not in text, nope


def test_titel_gekuerzt_und_hoechstens_8_je_tag(monkeypatch):
    _fake_module(monkeypatch, {"today": [{"all_day": False, "time": f"0{i}:00", "title": "x" * 200, "colors": []} for i in range(12)],
                               "tomorrow": [], "more": {}})
    r = df.familie()
    assert len(r["today"]) == 8 and all(len(i["title"]) == df.TITLE_MAX and i["title"].endswith("…") for i in r["today"])


def test_kaputte_eintraege_werden_verworfen(monkeypatch):
    _fake_module(monkeypatch, {"today": ["text", None, {"title": "ok", "time": "25-99", "colors": "#ffffff"}], "tomorrow": "x", "more": None})
    r = df.familie()
    assert r["today"] == [{"all_day": True, "time": None, "title": "ok", "colors": []}] and r["tomorrow"] == []
    assert r["more"] == {"today": 0, "tomorrow": 0}


def test_bereich_ist_im_schema_und_quelle_eingetragen(monkeypatch, tmp_path):
    assert "familie" in dd.AREAS and dd.TTL["familie"] > 0
    src = dd.default_sources(tmp_path, {"tasks_user": "till"})
    assert src["familie"] is df.familie


def test_builder_fehler_der_quelle_laesst_rest_stehen_und_schwaerzt(monkeypatch):
    _fake_module(monkeypatch, {"today": [{"all_day": False, "time": "10:00", "title": "Passwort geheim-token-123456", "colors": []}],
                               "tomorrow": [], "more": {}})
    b = dd.Builder({"familie": df.familie, "tasks": lambda: {"open": 1}}, secrets=lambda: {"geheim-token-123456"}, redact=lambda s: s)
    r = b.get()
    assert "geheim-token-123456" not in repr(r) and "[REDACTED]" in r["familie"]["today"][0]["title"]
    _fake_module(monkeypatch, RuntimeError("kaputt"))
    b2 = dd.Builder({"familie": df.familie, "tasks": lambda: {"open": 1}}, secrets=lambda: set(), redact=lambda s: s)
    r2 = b2.get()
    assert r2["familie"] is None and r2["tasks"] == {"open": 1}
