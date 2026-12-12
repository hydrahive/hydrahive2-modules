"""Orchestrator: kompletter Setup-Lauf, Fehlerpfade, Steuerung, Ueberwachung.

Alles Externe ist ersetzt (VM-Adapter, Image, Netz, HA) — kein Download, kein
QEMU, kein Netz. Geprueft wird die Ablauflogik und was im Store/in den
Settings landet.
"""
from __future__ import annotations

import asyncio

import pytest
from backend import (
    server_image,
    server_net,
    server_onboarding,
    server_setup,
    server_store,
    server_vm,
)


@pytest.fixture(autouse=True)
def _clean_server_row(_favorites_db):
    server_store.delete()
    yield
    server_store.delete()


class Env:
    """Ersatz fuer VM-Adapter, Image, Netz und HA; protokolliert Aufrufe."""
    def __init__(self):
        self.calls: list[str] = []
        self.preflight_ok = True
        self.vm_state = "stopped"
        self.ip: str | None = "192.168.178.77"
        self.ha_ready = True
        self.fail_onboarding: str | None = None
        self.ha_port = 80


@pytest.fixture
def env(monkeypatch, tmp_path):
    e = Env()
    monkeypatch.setattr(server_setup, "IP_TIMEOUT", 0.2)
    monkeypatch.setattr(server_setup, "HA_TIMEOUT", 0.3)
    monkeypatch.setattr(server_setup, "HA_POLL", 0.05)

    def preflight():
        ok = e.preflight_ok
        return {"ok": ok, "checks": [{"id": "kvm", "ok": ok, "required": True, "detail": "", "hint": "x"}]}

    async def fetch(cache_dir, on_progress=None, **_):
        e.calls.append("fetch")
        on_progress and on_progress(100)
        p = tmp_path / "img.qcow2"
        p.write_bytes(b"x")
        return p

    async def create(owner, image):
        e.calls.append("create")
        return "019f0000-aaaa-7bbb-8ccc-ddddeeeeffff"

    async def start(vm_id):
        e.calls.append("start")
        e.vm_state = "running"

    async def stop(vm_id, hard=False):
        e.calls.append("stop")
        e.vm_state = "stopped"

    async def delete(vm_id):
        e.calls.append("delete")

    async def find_ip(mac, bridge, timeout=0, interval=0):
        e.calls.append("find_ip")
        return e.ip

    async def run_onboarding(http, base, *, username, password):
        e.calls.append("onboarding")
        if e.fail_onboarding:
            raise server_onboarding.OnboardingError(e.fail_onboarding)
        return "acc"

    async def connect_ws(base):
        class WS:
            async def close(self): pass
        return WS()

    async def llat(ws, access, client_name, lifespan_days=3650):
        e.calls.append("token")
        return "LLAT-geheim-123", "2026.12.2"

    async def wait_ha(ip):
        if not e.ha_ready:
            raise server_setup.SetupError("ha_core_timeout")
        return e.ha_port

    monkeypatch.setattr(server_vm, "preflight", preflight)
    monkeypatch.setattr(server_vm, "cache_dir", lambda: tmp_path / "cache")
    monkeypatch.setattr(server_vm, "create", create)
    monkeypatch.setattr(server_vm, "start", start)
    monkeypatch.setattr(server_vm, "stop", stop)
    monkeypatch.setattr(server_vm, "delete", delete)
    monkeypatch.setattr(server_vm, "state", lambda vm_id: e.vm_state)
    monkeypatch.setattr(server_vm, "mac_for", lambda vm_id: "52:54:00:aa:bb:cc")
    monkeypatch.setattr(server_vm, "bridge", lambda: "br0")
    monkeypatch.setattr(server_image, "fetch_image", fetch)
    monkeypatch.setattr(server_net, "find_ip", find_ip)
    monkeypatch.setattr(server_onboarding, "run_onboarding", run_onboarding)
    monkeypatch.setattr(server_onboarding, "connect_ws", connect_ws)
    monkeypatch.setattr(server_onboarding, "create_long_lived_token", llat)
    monkeypatch.setattr(server_setup, "_wait_ha", wait_ha)
    return e


@pytest.fixture
def overrides(monkeypatch):
    """Settings-Overrides in ein Dict statt in die echte overrides.json."""
    store: dict[str, str] = {}
    import hydrahive.settings.overrides as ov
    monkeypatch.setattr(ov, "set_override", lambda k, v: store.__setitem__(k, v))
    monkeypatch.setattr(ov, "clear_override", lambda k: store.pop(k, None))
    monkeypatch.setattr(ov, "resolve", lambda k: store.get(k, ""))
    return store


async def _wait_done():
    for _ in range(200):
        if not server_setup.is_running():
            return
        await asyncio.sleep(0.02)
    raise AssertionError("Setup lief nicht aus")


async def test_full_run_reaches_ready_and_activates(env, overrides):
    await server_setup.start_setup("admin", activate=True)
    await _wait_done()
    rec = server_store.get()
    assert rec["status"] == "ready", rec
    assert env.calls[:3] == ["fetch", "create", "start"]
    assert rec["ip"] == "192.168.178.77" and rec["ha_version"] == "2026.12.2"
    assert server_store.secret(rec, "token_enc") == "LLAT-geheim-123"
    assert rec["port"] == 80
    assert overrides["homeassistant_url"] == "http://192.168.178.77"
    assert overrides["homeassistant_token"] == "LLAT-geheim-123"
    assert server_store.public(rec)["url"] == "http://192.168.178.77"


async def test_port_8123_is_used_when_ha_serves_there(env, overrides):
    env.ha_port = 8123
    await server_setup.start_setup("admin", activate=True)
    await _wait_done()
    assert server_store.get()["port"] == 8123
    assert overrides["homeassistant_url"] == "http://192.168.178.77:8123"


async def test_secrets_never_plaintext_in_store_or_public(env, overrides):
    await server_setup.start_setup("admin", activate=False)
    await _wait_done()
    from hydrahive.db.connection import db
    with db() as c:
        raw = dict(c.execute("SELECT * FROM module_homeassistant_server WHERE id=1").fetchone())
    assert "LLAT-geheim-123" not in "".join(str(v) for v in raw.values())
    pub = server_store.public(server_store.get())
    assert "token_enc" not in pub and "admin_pw_enc" not in pub
    assert pub["has_token"] is True and pub["has_password"] is True
    pw = server_store.secret(server_store.get(), "admin_pw_enc")
    assert pw and pw not in str(pub)


async def test_no_activate_leaves_settings_untouched(env, overrides):
    await server_setup.start_setup("admin", activate=False)
    await _wait_done()
    assert server_store.get()["status"] == "ready"
    assert overrides == {}


async def test_preflight_failure_stops_before_download(env, overrides):
    env.preflight_ok = False
    await server_setup.start_setup("admin", activate=True)
    await _wait_done()
    rec = server_store.get()
    assert rec["status"] == "error" and rec["error_code"] == "ha_preflight_failed"
    assert rec["error_params"]["failed"] == ["kvm"]
    assert "fetch" not in env.calls


async def test_no_ip_is_clear_error(env, overrides):
    env.ip = None
    await server_setup.start_setup("admin", activate=True)
    await _wait_done()
    assert server_store.get()["error_code"] == "ha_ip_not_found"


async def test_core_timeout(env, overrides):
    env.ha_ready = False
    await server_setup.start_setup("admin", activate=True)
    await _wait_done()
    assert server_store.get()["error_code"] == "ha_core_timeout"


async def test_onboarding_failure_keeps_password_for_recovery(env, overrides):
    env.fail_onboarding = "ha_onboarding_failed"
    await server_setup.start_setup("admin", activate=True)
    await _wait_done()
    rec = server_store.get()
    assert rec["error_code"] == "ha_onboarding_failed"
    assert server_store.secret(rec, "admin_pw_enc")  # Zugang nicht verloren
    assert overrides == {}


async def test_second_setup_while_running_is_refused(env, overrides):
    await server_setup.start_setup("admin", activate=False)
    with pytest.raises(server_setup.SetupError) as ei:
        await server_setup.start_setup("admin", activate=False)
    assert ei.value.code == "ha_setup_busy"
    await _wait_done()


async def test_setup_when_ready_is_refused(env, overrides):
    await server_setup.start_setup("admin", activate=False)
    await _wait_done()
    with pytest.raises(server_setup.SetupError) as ei:
        await server_setup.start_setup("admin", activate=False)
    assert ei.value.code == "ha_server_exists"


async def test_retry_after_error_cleans_old_vm(env, overrides):
    env.ip = None
    await server_setup.start_setup("admin", activate=False)
    await _wait_done()
    env.ip = "192.168.178.77"
    env.calls.clear()
    await server_setup.start_setup("admin", activate=False)
    await _wait_done()
    assert "delete" in env.calls and server_store.get()["status"] == "ready"


async def test_power_stop_start(env, overrides):
    await server_setup.start_setup("admin", activate=False)
    await _wait_done()
    await server_setup.power("stop")
    assert server_store.get()["want_running"] == 0 and env.vm_state == "stopped"
    await server_setup.power("start")
    assert server_store.get()["want_running"] == 1 and env.vm_state == "running"


async def test_power_requires_ready(env):
    with pytest.raises(server_setup.SetupError) as ei:
        await server_setup.power("start")
    assert ei.value.code == "ha_server_not_ready"


async def test_remove_deletes_vm_row_and_our_settings(env, overrides):
    await server_setup.start_setup("admin", activate=True)
    await _wait_done()
    await server_setup.remove()
    assert server_store.get() is None and "delete" in env.calls
    assert "homeassistant_url" not in overrides and "homeassistant_token" not in overrides


async def test_remove_keeps_foreign_connection(env, overrides):
    await server_setup.start_setup("admin", activate=False)
    await _wait_done()
    overrides["homeassistant_url"] = "http://192.168.178.10:8123"  # alte, fremde HA-Instanz
    overrides["homeassistant_token"] = "fremd"
    await server_setup.remove()
    assert overrides["homeassistant_token"] == "fremd"


async def test_watch_restarts_vm_after_host_reboot(env, overrides):
    await server_setup.start_setup("admin", activate=False)
    await _wait_done()
    env.vm_state = "stopped"          # Host neu gestartet, QEMU weg
    env.calls.clear()
    await server_setup.watch()
    assert "start" in env.calls


async def test_watch_respects_user_stop(env, overrides):
    await server_setup.start_setup("admin", activate=False)
    await _wait_done()
    await server_setup.power("stop")
    env.calls.clear()
    await server_setup.watch()
    assert "start" not in env.calls


async def test_watch_marks_interrupted_setup(env, overrides):
    server_store.create("admin", status="downloading")   # Prozess mitten im Lauf gestorben
    await server_setup.watch()
    assert server_store.get()["error_code"] == "ha_setup_interrupted"


async def test_watch_vm_missing(env, overrides, monkeypatch):
    await server_setup.start_setup("admin", activate=False)
    await _wait_done()
    monkeypatch.setattr(server_vm, "state", lambda vm_id: None)
    await server_setup.watch()
    assert server_store.get()["error_code"] == "ha_vm_missing"


async def test_watch_follows_changed_ip_and_updates_active_connection(env, overrides, monkeypatch):
    await server_setup.start_setup("admin", activate=True)
    await _wait_done()
    env.vm_state = "running"

    async def neigh(bridge):
        return "192.168.178.99 dev br0 lladdr 52:54:00:aa:bb:cc REACHABLE\n"
    monkeypatch.setattr(server_net, "neighbors", neigh)
    await server_setup.watch()
    assert server_store.get()["ip"] == "192.168.178.99"
    assert overrides["homeassistant_url"] == "http://192.168.178.99"


async def test_watch_without_server_is_noop(env):
    await server_setup.watch()


async def test_wait_ha_probes_both_ports_and_returns_the_one_that_answers():
    import httpx
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.port)
        if request.url.port in (None, 80):
            return httpx.Response(200, json=[{"step": "user", "done": False}])
        raise httpx.ConnectError("zu")

    assert await server_setup._wait_ha("10.0.0.5", transport=httpx.MockTransport(handler)) == 80


async def test_wait_ha_finds_8123_when_80_is_closed():
    import httpx

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.port == 8123:
            return httpx.Response(200, json=[])
        raise httpx.ConnectError("zu")

    assert await server_setup._wait_ha("10.0.0.5", transport=httpx.MockTransport(handler)) == 8123


async def test_wait_ha_ignores_redirect_placeholder(monkeypatch):
    """Vor dem Core-Start antwortet ein Platzhalter mit 307 — das ist NICHT bereit."""
    import httpx
    monkeypatch.setattr(server_setup, "HA_TIMEOUT", 0.3)
    monkeypatch.setattr(server_setup, "HA_POLL", 0.05)
    t = httpx.MockTransport(lambda r: httpx.Response(307, headers={"location": "http://x/"}))
    with pytest.raises(server_setup.SetupError) as ei:
        await server_setup._wait_ha("10.0.0.5", transport=t)
    assert ei.value.code == "ha_core_timeout"
