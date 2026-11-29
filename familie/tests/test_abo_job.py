"""Der 30-Minuten-Job ist im Kern-Mechanismus registriert und holt alle Abos."""
from __future__ import annotations

import asyncio




class _Ctx:
    def __init__(self) -> None:
        self.jobs: list[tuple] = []
        self.routers: list = []
        self.migrations: list = []
        self.tools: list = []

    def register_tool(self, t) -> None:
        self.tools.append(t)

    def register_router(self, r) -> None:
        self.routers.append(r)

    def register_migrations(self, d) -> None:
        self.migrations.append(d)

    def register_job(self, name, fn, interval_seconds, *, initial_delay_seconds=5.0) -> None:
        self.jobs.append((name, fn, interval_seconds, initial_delay_seconds))


def test_job_registered_every_30_minutes() -> None:
    import backend

    ctx = _Ctx()
    backend.register(ctx)
    assert len(ctx.jobs) == 1
    name, fn, interval, delay = ctx.jobs[0]
    assert (name, interval) == ("refresh_subscriptions", 1800)
    assert asyncio.iscoroutinefunction(fn) and delay > 0 and ctx.routers and ctx.migrations


def test_real_context_accepts_the_job() -> None:
    """Gegen den echten Kern-Kontext: kein Tippfehler in Name oder Argumenten."""
    import inspect

    import backend
    from hydrahive.modules.context import ModuleContext

    params = inspect.signature(ModuleContext.register_job).parameters
    assert {"name", "fn", "interval_seconds", "initial_delay_seconds"} <= set(params)
    assert inspect.signature(backend.register).parameters.keys() == {"ctx"}


def test_job_runs_refresh_for_every_subscription_and_survives_errors(client, admin_headers, monkeypatch) -> None:
    from backend import abo
    from conftest import PREFIX, USERS

    client.post(f"{PREFIX}/persons", headers=admin_headers,
                json={"name": "Papa", "color": "#336699", "user_id": USERS["admin"][0]})
    ids = [client.post(f"{PREFIX}/calendars", headers=admin_headers,
                       json={"name": f"A{i}", "kind": "subscription", "url": f"https://93.184.216.{30 + i}/c.ics"}).json()["id"]
           for i in range(3)]
    client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Lokal"})
    called: list[int] = []

    async def fake(cid: int) -> dict:
        called.append(cid)
        if cid == ids[0]:
            raise RuntimeError("kaputt")
        return {"ok": True}

    monkeypatch.setattr(abo, "refresh_calendar", fake)
    asyncio.run(abo.refresh_all())
    assert sorted(called) == sorted(ids)                  # alle Abos, der lokale Kalender nicht, Fehler stoppt nichts
