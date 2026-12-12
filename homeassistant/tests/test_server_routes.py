"""Server-Routen: Rechte, Statuscodes, keine Geheimnisse in Antworten."""
from __future__ import annotations

import pytest
from backend import server_setup, server_store, server_vm

BASE = "/api/modules/homeassistant/server"


def _headers(client, name):
    r = client.post("/api/auth/login", json={"username": name, "password": "testpass123"})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture(autouse=True)
def _clean(_favorites_db):
    server_store.delete()
    yield
    server_store.delete()


@pytest.fixture
def fake_setup(monkeypatch):
    calls = []

    async def start_setup(owner, *, activate):
        calls.append(("setup", owner, activate))
        return server_store.create(owner, status="preflight")

    async def power(action):
        calls.append(("power", action))
        return server_store.public(server_store.get())

    async def remove():
        calls.append(("remove",))
        server_store.delete()

    monkeypatch.setattr(server_setup, "start_setup", start_setup)
    monkeypatch.setattr(server_setup, "power", power)
    monkeypatch.setattr(server_setup, "remove", remove)
    monkeypatch.setattr(server_vm, "preflight", lambda: {"ok": True, "checks": []})
    return calls


def test_all_routes_require_login(client):
    assert client.get(BASE).status_code in (401, 403)
    assert client.get(BASE + "/preflight").status_code in (401, 403)
    assert client.post(BASE + "/setup", json={}).status_code in (401, 403)
    assert client.delete(BASE).status_code in (401, 403)
    assert client.get(BASE + "/credentials").status_code in (401, 403)


def test_status_empty_for_normal_user(client, fake_setup):
    r = client.get(BASE, headers=_headers(client, "testuser"))
    assert r.status_code == 200
    assert r.json() == {"server": None, "busy": False}


def test_normal_user_cannot_manage(client, fake_setup):
    h = _headers(client, "testuser")
    assert client.post(BASE + "/setup", json={}, headers=h).status_code == 403
    assert client.post(BASE + "/power", json={"action": "stop"}, headers=h).status_code == 403
    assert client.delete(BASE, headers=h).status_code == 403
    assert client.post(BASE + "/activate", headers=h).status_code == 403
    assert client.get(BASE + "/credentials", headers=h).status_code == 403
    assert fake_setup == []


def test_admin_can_start_setup(client, fake_setup):
    r = client.post(BASE + "/setup", json={"activate": False}, headers=_headers(client, "admin"))
    assert r.status_code == 202, r.text
    assert fake_setup == [("setup", "admin", False)]
    assert r.json()["server"]["status"] == "preflight"


def test_status_never_contains_secrets(client, fake_setup):
    server_store.create("admin", status="ready", ip="10.0.0.5",
                        token_enc=server_store.encrypt("LLAT-geheim"),
                        admin_pw_enc=server_store.encrypt("pw-geheim-1234"))
    r = client.get(BASE, headers=_headers(client, "testuser"))
    assert r.status_code == 200
    assert "LLAT-geheim" not in r.text and "pw-geheim-1234" not in r.text
    assert "_enc" not in r.text
    assert r.json()["server"]["has_token"] is True


def test_credentials_only_admin_and_no_store(client):
    server_store.create("admin", status="ready", admin_user="hydrahive",
                        admin_pw_enc=server_store.encrypt("pw-geheim-1234"))
    r = client.get(BASE + "/credentials", headers=_headers(client, "admin"))
    assert r.status_code == 200
    assert r.json() == {"username": "hydrahive", "password": "pw-geheim-1234"}
    assert r.headers["cache-control"] == "no-store"


def test_credentials_never_returns_token(client):
    server_store.create("admin", status="ready", admin_user="hydrahive",
                        admin_pw_enc=server_store.encrypt("pw"),
                        token_enc=server_store.encrypt("LLAT-geheim"))
    r = client.get(BASE + "/credentials", headers=_headers(client, "admin"))
    assert "LLAT-geheim" not in r.text


def test_credentials_404_without_server(client):
    assert client.get(BASE + "/credentials", headers=_headers(client, "admin")).status_code == 404


def test_error_codes_mapped(client, monkeypatch):
    async def busy(owner, *, activate):
        raise server_setup.SetupError("ha_setup_busy")
    monkeypatch.setattr(server_setup, "start_setup", busy)
    r = client.post(BASE + "/setup", json={}, headers=_headers(client, "admin"))
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "ha_setup_busy"


def test_core_too_old_is_501(client, monkeypatch):
    def boom():
        raise server_vm.VMError("ha_core_too_old")
    monkeypatch.setattr(server_vm, "preflight", boom)
    r = client.get(BASE + "/preflight", headers=_headers(client, "admin"))
    assert r.status_code == 501
    assert r.json()["detail"]["code"] == "ha_core_too_old"


def test_power_and_remove(client, fake_setup):
    server_store.create("admin", status="ready", vm_id="v1")
    h = _headers(client, "admin")
    assert client.post(BASE + "/power", json={"action": "stop"}, headers=h).status_code == 200
    assert client.delete(BASE, headers=h).status_code == 204
    assert fake_setup == [("power", "stop"), ("remove",)]
