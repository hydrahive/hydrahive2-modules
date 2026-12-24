"""K2: Keine Aufnahme vom Mikrofon gelangt über das Tonstudio zu einem Musikmodell. Der Anbieter wird nie echt aufgerufen."""
from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from test_exports import P, code, kleine_stuecke  # noqa: F401 - Fixture
from test_produce import _order, anbieter  # noqa: F401 - Fixture
from test_recordings import aufnahme

BACKEND = Path(__file__).parents[1] / "backend"


def test_regel_ist_dieselbe_wie_im_frontend():
    from backend import storage
    pfade = json.loads((Path(__file__).parent / "recording_paths.json").read_text())
    assert [p for p in pfade["recording"] if not storage.is_recording(p)] == [] and [p for p in pfade["other"] if storage.is_recording(p)] == []


@pytest.mark.parametrize("weg", ["pfad", "umweg", "datei verknuepft", "clips verknuepft"])
def test_aufnahme_ist_nie_eine_vorlage(client, auth_headers, ws, tmp_path, anbieter, weg):  # noqa: F811
    """Auch dann nicht, wenn ihre Begleitdatei „template“ behauptet oder ``clips/`` auf die Aufnahmen zeigt."""
    rel = aufnahme(client, auth_headers)["source_rel"]
    (ws / rel).with_suffix(".json").write_text(json.dumps({"origin": "template", "name": "x"}))
    clips = ws / "tonstudio" / "clips"
    clips.mkdir(exist_ok=True)
    falsch = {"pfad": rel, "umweg": rel.replace("recordings", "clips/../recordings")}.get(weg, rel.replace("recordings", "clips"))
    link = None
    if weg == "datei verknuepft":
        link = ws / falsch
        link.symlink_to(ws / rel)
        link.with_suffix(".json").write_text(json.dumps({"origin": "template"}))
    elif weg == "clips verknuepft":
        clips.rename(tmp_path / "clips")
        link = clips
        link.symlink_to(ws / "tonstudio" / "recordings")
    try:
        assert code(_order(client, auth_headers, falsch)) == (404, "clip_not_found") and anbieter["calls"] == []
        herkunft = {i["origin"] for i in client.get(f"{P}/library", headers=auth_headers).json()}
        assert herkunft == {"recording"}
    finally:
        if link:
            link.unlink()


def test_erzeugen_nimmt_keine_datei_an(client, auth_headers, monkeypatch):
    """``generate`` schickt nur Text. Angaben zu Dateien fallen beim Prüfen weg."""
    from backend.providers import _base, openrouter
    rel, gesendet = aufnahme(client, auth_headers)["source_rel"], []

    async def live():
        return [{"id": "google/lyria-4", "name": "Lyria 4"}]

    async def run(self, model_id, prompt, content):
        gesendet.append(content)
        raise _base.ProviderError("aus")
    monkeypatch.setattr(openrouter, "_live_audio_models", live)
    monkeypatch.setattr(openrouter.OpenRouterBackend, "_run", run)
    auftrag = {"description": "Klavier", "template_rel": rel, "source_rel": rel, "audio": rel, "references": [rel]}
    assert client.post(f"{P}/generate", json={"model": "google/lyria-4", "request": auftrag}, headers=auth_headers).status_code == 422
    assert gesendet == ["Klavier"]


def test_nur_ein_weg_schickt_klang_hinaus():
    """Kommt ein weiterer dazu, muss er hier auffallen und die Sperre bekommen."""
    quelltext = {f.relative_to(BACKEND).as_posix(): f.read_text() for f in BACKEND.rglob("*.py")}
    wo = lambda muster: sorted(n for n, t in quelltext.items() if re.search(muster, t))  # noqa: E731
    assert wo(r"httpx\.|requests\.|urllib|aiohttp") == ["providers/openrouter.py"]
    assert wo("input_audio") == ["providers/openrouter.py"] and wo(r"\.arrange\(") == ["produce.py"] and wo(r"backend\.generate\(") == ["generate.py"]
    assert wo(r"produce\.start\(") == ["routes_produce.py"] and "produce.template_path(" in quelltext["routes_produce.py"]
