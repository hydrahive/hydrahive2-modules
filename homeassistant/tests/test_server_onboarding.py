"""Onboarding + Langzeit-Token gegen einen HA-Attrappen-Server (kein echtes HA)."""
from __future__ import annotations

import json

import httpx
import pytest
from backend import server_onboarding as ob

BASE = "http://ha.test:8123"


class FakeHA:
    def __init__(self, steps_done: tuple[str, ...] = ()):
        self.calls: list[tuple[str, str]] = []
        self.done = set(steps_done)
        self.token_request: dict | None = None

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        self.calls.append((request.method, path))
        if path == "/api/onboarding" and request.method == "GET":
            return httpx.Response(200, json=[
                {"step": s, "done": s in self.done} for s in ("user", "core_config", "analytics", "integration")])
        if path == "/api/onboarding/users":
            body = json.loads(request.content)
            assert body["username"] and body["password"] and body["client_id"]
            self.done.add("user")
            return httpx.Response(200, json={"auth_code": "code-1"})
        if path == "/auth/token":
            return httpx.Response(200, json={"access_token": "acc-1", "refresh_token": "r"})
        if path.startswith("/api/onboarding/"):
            assert request.headers["authorization"] == "Bearer acc-1"
            self.done.add(path.rsplit("/", 1)[1])
            return httpx.Response(200, json={"auth_code": "x"} if path.endswith("integration") else {})
        raise AssertionError(f"unerwartet: {request.method} {path}")


def _client(fake: FakeHA) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(fake.handler), base_url=BASE)


async def test_run_onboarding_all_steps_in_order():
    fake = FakeHA()
    async with _client(fake) as http:
        access = await ob.run_onboarding(http, BASE, username="hydrahive", password="pw-123456789")
    assert access == "acc-1"
    paths = [p for _, p in fake.calls]
    assert paths.index("/api/onboarding/users") < paths.index("/auth/token") < paths.index("/api/onboarding/core_config")
    assert {"core_config", "analytics", "integration"} <= fake.done


async def test_onboarding_already_done_is_refused():
    fake = FakeHA(steps_done=("user", "core_config", "analytics", "integration"))
    async with _client(fake) as http:
        with pytest.raises(ob.OnboardingError) as ei:
            await ob.run_onboarding(http, BASE, username="u", password="p" * 12)
    assert ei.value.code == "ha_onboarding_done"
    assert ("POST", "/api/onboarding/users") not in fake.calls


async def test_resume_partial_onboarding_skips_user_step_only_if_token_known():
    """User-Schritt schon erledigt, aber kein Zugriff -> klarer Fehler statt Raten."""
    fake = FakeHA(steps_done=("user",))
    async with _client(fake) as http:
        with pytest.raises(ob.OnboardingError) as ei:
            await ob.run_onboarding(http, BASE, username="u", password="p" * 12)
    assert ei.value.code == "ha_onboarding_partial"


class FakeWS:
    """Minimaler Websocket: auth_required -> auth_ok -> Token-Antwort."""
    def __init__(self, success=True):
        self.sent: list[dict] = []
        self.success = success
        self._queue = [json.dumps({"type": "auth_required"}), json.dumps({"type": "auth_ok", "ha_version": "2026.12.2"})]

    async def recv(self):
        if self._queue:
            return self._queue.pop(0)
        return json.dumps({"id": 1, "type": "result", "success": self.success,
                           "result": "LLAT-xyz" if self.success else None,
                           "error": None if self.success else {"code": "invalid_format", "message": "nope"}})

    async def send(self, data):
        self.sent.append(json.loads(data))


async def test_long_lived_token_request_shape():
    ws = FakeWS()
    token, version = await ob.create_long_lived_token(ws, "acc-1", client_name="HydraHive")
    assert token == "LLAT-xyz" and version == "2026.12.2"
    req = ws.sent[-1]
    assert req["type"] == "auth/long_lived_access_token"
    assert isinstance(req["client_icon"], str)  # None lehnt HA ab (im Test gegen echtes HA gefunden)
    assert req["lifespan"] >= 365
    assert ws.sent[0] == {"type": "auth", "access_token": "acc-1"}


async def test_long_lived_token_error():
    with pytest.raises(ob.OnboardingError) as ei:
        await ob.create_long_lived_token(FakeWS(success=False), "acc-1", client_name="HydraHive")
    assert ei.value.code == "ha_token_failed"


def test_generated_password_is_strong_and_unique():
    a, b = ob.generate_password(), ob.generate_password()
    assert a != b and len(a) >= 20
    assert any(c.isdigit() for c in a) and any(c.isalpha() for c in a)
