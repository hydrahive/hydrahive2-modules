"""Vault: Die Familie-Werkzeuge stehen im Manifest unter `sensitive_tools`; der Kern sperrt sie dann zentral
(`vault/agent_gate.py`, aufgerufen im `runner/dispatcher.py`) bei gesperrtem Vault und bei Kanal-Läufen."""
from __future__ import annotations

from types import SimpleNamespace

from conftest import MODULE_DIR


def _fake_registry(monkeypatch):
    from hydrahive.modules.manifest import ModuleManifest
    from hydrahive.modules import registry

    manifest = ModuleManifest.load(MODULE_DIR / "manifest.json")
    monkeypatch.setattr(registry, "REGISTRY", {"familie": SimpleNamespace(loaded=True, manifest=manifest)})
    return manifest


def test_manifest_marks_both_tools_sensitive_and_names_match_registered_tools(monkeypatch) -> None:
    import backend

    manifest = _fake_registry(monkeypatch)
    assert manifest.vault is True
    assert dict(manifest.sensitive_tools) == {"familie_termine_lesen": "privat", "familie_termin_anlegen": "privat"}

    class Ctx:
        tools: list = []

        def register_router(self, r): ...
        def register_migrations(self, d): ...
        def register_tool(self, t): self.tools.append(t)
        def register_job(self, *a, **k): ...

    ctx = Ctx()
    ctx.tools = []
    backend.register(ctx)
    assert {t.name for t in ctx.tools} == set(dict(manifest.sensitive_tools))     # kein Werkzeug ohne Sperre


def test_gate_blocks_when_vault_locked_and_for_channels(monkeypatch) -> None:
    from hydrahive.vault import agent_gate

    _fake_registry(monkeypatch)
    assert {"familie_termine_lesen", "familie_termin_anlegen"} <= agent_gate.vault_tools()
    for tool in ("familie_termine_lesen", "familie_termin_anlegen"):
        r = agent_gate.blocked(tool, "mama")                       # Vault des Nutzers nicht entsperrt
        assert r is not None and "Vault gesperrt" in r.error
        r = agent_gate.blocked(tool, "mama", channel="whatsapp")   # Kanal: nie Daten
        assert r is not None and "WhatsApp" in r.error


def test_gegenprobe_without_manifest_entry_tools_are_not_gated(monkeypatch) -> None:
    """Ohne `sensitive_tools` im Manifest liefe das Werkzeug an der Sperre vorbei – der Eintrag ist also nötig."""
    from hydrahive.modules import registry
    from hydrahive.modules.manifest import ModuleManifest
    from hydrahive.vault import agent_gate

    manifest = ModuleManifest.load(MODULE_DIR / "manifest.json")
    bare = SimpleNamespace(**{**manifest.__dict__, "sensitive_tools": ()})
    monkeypatch.setattr(registry, "REGISTRY", {"familie": SimpleNamespace(loaded=True, manifest=bare)})
    assert agent_gate.blocked("familie_termine_lesen", "mama") is None
