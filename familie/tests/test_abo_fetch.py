"""Abo abholen mit gemocktem HTTP (kein echtes Netz). Hosts sind öffentliche IP-Literale, damit kein DNS nötig ist;
die Host-Prüfung des Kerns (`resolve_validated_ip`) läuft echt – nur der Transport ist ersetzt."""
from __future__ import annotations

import asyncio
import urllib.parse

import httpx
import pytest
from conftest import PREFIX, USERS
from hydrahive.net import ssrf

URL = "https://93.184.216.34/cal.ics"


def cal(*uids: str, extra: str = "") -> bytes:
    ev = "".join(f"BEGIN:VEVENT\r\nUID:{u}\r\nDTSTART:20261201T100000Z\r\nDTEND:20261201T110000Z\r\nSUMMARY:{u}\r\n"
                 f"END:VEVENT\r\n" for u in uids)
    return f"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//\r\n{ev}{extra}END:VCALENDAR\r\n".encode()


@pytest.fixture
def fam(client, admin_headers):
    client.post(f"{PREFIX}/persons", headers=admin_headers,
                json={"name": "Papa", "color": "#336699", "user_id": USERS["admin"][0]})


@pytest.fixture
def abo_id(client, admin_headers, fam):
    r = client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Abo", "kind": "subscription", "url": URL})
    assert r.status_code == 201, r.text
    return r.json()["id"]


@pytest.fixture
def http(monkeypatch):
    """Ersetzt den Transport von safe_async_client; `http.handler` setzen. Die Host-Prüfung bleibt die echte."""
    from backend import abo

    state = type("S", (), {"handler": None, "calls": []})()

    def factory(url: str, *, timeout: float):
        ssrf.resolve_validated_ip(urllib.parse.urlparse(url).hostname or "")      # echt: wirft SsrfBlocked bei intern
        state.calls.append(url)

        async def go(request: httpx.Request) -> httpx.Response:
            return await state.handler(request)

        return httpx.AsyncClient(transport=httpx.MockTransport(go), timeout=timeout, follow_redirects=False)

    monkeypatch.setattr(abo, "safe_async_client", factory)
    return state


def ok(data: bytes):
    async def h(request):
        return httpx.Response(200, content=data, headers={"content-type": "text/calendar"})
    return h


def refresh(client, h, cid):
    return client.post(f"{PREFIX}/calendars/{cid}/refresh", headers=h)


def titles(cid):
    from hydrahive.db.connection import db

    with db() as conn:
        return sorted(r["uid"] for r in conn.execute(
            "SELECT uid FROM module_familie_events WHERE calendar_id = ? AND recurrence_parent_id IS NULL", (cid,)))


def calendar(client, h, cid):
    return next(c for c in client.get(f"{PREFIX}/calendars", headers=h).json() if c["id"] == cid)


def test_success_stores_events_for_all_and_marks_fetch(client, admin_headers, mama_headers, abo_id, http) -> None:
    http.handler = ok(cal("a", "b"))
    r = refresh(client, admin_headers, abo_id)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["ok"] is True and j["neu"] == 2 and j["entfernt"] == 0 and j["error"] is None
    assert titles(abo_id) == ["a", "b"]
    c = calendar(client, admin_headers, abo_id)
    assert c["last_fetch"] and c["last_error"] is None
    from hydrahive.db.connection import db

    with db() as conn:
        rows = conn.execute("SELECT visibility, created_by_user_id FROM module_familie_events WHERE calendar_id = ?",
                            (abo_id,)).fetchall()
        assert {(r["visibility"], r["created_by_user_id"]) for r in rows} == {("all", f"abo:{abo_id}")}
        assert conn.execute("SELECT COUNT(*) FROM module_familie_event_persons").fetchone()[0] == 0


def test_only_admin_may_refresh(client, admin_headers, mama_headers, abo_id, http) -> None:
    http.handler = ok(cal("a"))
    assert refresh(client, mama_headers, abo_id).status_code == 403
    assert http.calls == []


def test_refresh_local_calendar_and_unknown(client, admin_headers, fam, http) -> None:
    local = client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "L"}).json()["id"]
    r = refresh(client, admin_headers, local)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "calendar_not_subscription"
    assert refresh(client, admin_headers, 99999).status_code == 404


def test_second_refresh_updates_and_removes_vanished_uid(client, admin_headers, abo_id, http) -> None:
    http.handler = ok(cal("a", "b", "c"))
    refresh(client, admin_headers, abo_id)
    http.handler = ok(cal("a", "c"))                              # b ist in der Quelle verschwunden
    j = refresh(client, admin_headers, abo_id).json()
    assert (j["neu"], j["aktualisiert"], j["entfernt"]) == (0, 2, 1)
    assert titles(abo_id) == ["a", "c"]


def test_series_exceptions_removed_with_vanished_master(client, admin_headers, abo_id, http) -> None:
    s = ("BEGIN:VEVENT\r\nUID:s\r\nDTSTART:20261201T100000Z\r\nDTEND:20261201T110000Z\r\nSUMMARY:S\r\nRRULE:FREQ=DAILY;COUNT=3\r\n"
         "EXDATE:20261202T100000Z\r\nEND:VEVENT\r\n")
    http.handler = ok(cal("x", extra=s))
    refresh(client, admin_headers, abo_id)
    http.handler = ok(cal("x"))
    refresh(client, admin_headers, abo_id)
    from hydrahive.db.connection import db

    with db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM module_familie_events WHERE calendar_id = ?", (abo_id,)).fetchone()[0] == 1


def test_broken_source_deletes_nothing_and_shows_error(client, admin_headers, abo_id, http) -> None:
    http.handler = ok(cal("a", "b"))
    refresh(client, admin_headers, abo_id)
    for body, code in ((b"<html>Login</html>", "ics_invalid"), (b"", "ics_invalid"),
                       (("BEGIN:VCALENDAR\r\n" + "BEGIN:VEVENT\r\n" * 30 + "END:VEVENT\r\n" * 30 + "END:VCALENDAR\r\n").encode(),
                        "ics_nesting")):
        http.handler = ok(body)
        j = refresh(client, admin_headers, abo_id).json()
        assert j == {**j, "ok": False, "error": code}
        assert titles(abo_id) == ["a", "b"]                         # alter Stand bleibt
        assert calendar(client, admin_headers, abo_id)["last_error"] == code
    http.handler = ok(cal("a", "b"))                                # danach wieder gesund → Fehler weg
    refresh(client, admin_headers, abo_id)
    assert calendar(client, admin_headers, abo_id)["last_error"] is None


def test_http_errors_delete_nothing(client, admin_headers, abo_id, http) -> None:
    http.handler = ok(cal("a"))
    refresh(client, admin_headers, abo_id)

    async def e404(request):
        return httpx.Response(404)

    async def e500(request):
        return httpx.Response(503)

    for h, code in ((e404, "http_404"), (e500, "http_503")):
        http.handler = h
        assert refresh(client, admin_headers, abo_id).json()["error"] == code
        assert titles(abo_id) == ["a"]
    assert calendar(client, admin_headers, abo_id)["last_error"] == "http_503"


def test_one_broken_event_is_visible_at_calendar_but_rest_stored(client, admin_headers, abo_id, http) -> None:
    bad = "BEGIN:VEVENT\r\nUID:kaputt\r\nDTSTART:2026XX01\r\nSUMMARY:k\r\nEND:VEVENT\r\n"
    http.handler = ok(cal("a", extra=bad))
    j = refresh(client, admin_headers, abo_id).json()
    assert j["ok"] is True and j["fehler_anzahl"] == 1 and j["neu"] == 1
    assert calendar(client, admin_headers, abo_id)["last_error"] == "partial_errors:1"


def test_too_large_aborts_while_streaming(client, admin_headers, abo_id, http) -> None:
    sent = {"chunks": 0}

    async def body():
        yield b"BEGIN:VCALENDAR\r\n"
        for _ in range(100):                                        # 100 MB angeboten
            sent["chunks"] += 1
            yield b"X" * (1024 * 1024)

    async def h(request):
        return httpx.Response(200, content=body())

    http.handler = h
    j = refresh(client, admin_headers, abo_id).json()
    assert j["ok"] is False and j["error"] == "too_large"
    assert sent["chunks"] <= 7                                      # bei 5 MB abgebrochen, nicht alles gelesen
    assert titles(abo_id) == [] and calendar(client, admin_headers, abo_id)["last_error"] == "too_large"


def test_too_large_by_content_length_header(client, admin_headers, abo_id, http) -> None:
    async def h(request):
        return httpx.Response(200, content=b"BEGIN:VCALENDAR", headers={"content-length": str(6 * 1024 * 1024)})

    http.handler = h
    # httpx prüft Content-Length gegen den Körper nicht im MockTransport – unser Vorab-Check greift
    assert refresh(client, admin_headers, abo_id).json()["error"] == "too_large"


def test_exactly_5mb_is_not_too_large_by_size(client, admin_headers, abo_id, http) -> None:
    pad = "X-PAD:" + "a" * 70 + "\r\n"
    base = cal("a")
    n = (5 * 1024 * 1024 - len(base)) // len(pad)
    data = base.replace(b"END:VCALENDAR", (pad * n).encode() + b"END:VCALENDAR")
    assert len(data) <= 5 * 1024 * 1024
    http.handler = ok(data)
    assert refresh(client, admin_headers, abo_id).json()["error"] != "too_large"


def test_timeout_http(client, admin_headers, abo_id, http) -> None:
    async def h(request):
        raise httpx.ReadTimeout("zu langsam", request=request)

    http.handler = h
    j = refresh(client, admin_headers, abo_id).json()
    assert j["ok"] is False and j["error"] == "timeout"
    assert calendar(client, admin_headers, abo_id)["last_error"] == "timeout"


def test_total_deadline(client, admin_headers, abo_id, http, monkeypatch) -> None:
    from backend import abo

    monkeypatch.setattr(abo, "TOTAL_SECONDS", 0.2)

    async def slow(request):
        await asyncio.sleep(5)
        return httpx.Response(200, content=cal("a"))

    http.handler = slow
    assert refresh(client, admin_headers, abo_id).json()["error"] == "timeout"


def test_network_error(client, admin_headers, abo_id, http) -> None:
    async def h(request):
        raise httpx.ConnectError("nein", request=request)

    http.handler = h
    assert refresh(client, admin_headers, abo_id).json()["error"] == "network_error"


def test_private_address_blocked_at_fetch_even_if_saved(client, admin_headers, abo_id, http) -> None:
    """Auch eine (am Speichern vorbei) in der DB stehende interne Adresse wird nie angefragt."""
    from hydrahive.db.connection import db

    with db() as conn:
        conn.execute("UPDATE module_familie_calendars SET url = 'https://192.168.1.1/a.ics' WHERE id = ?", (abo_id,))
    http.handler = ok(cal("a"))
    j = refresh(client, admin_headers, abo_id).json()
    assert j["ok"] is False and j["error"] == "url_blocked" and http.calls == []
    with db() as conn:
        conn.execute("UPDATE module_familie_calendars SET url = 'http://example.org/a.ics' WHERE id = ?", (abo_id,))
    assert refresh(client, admin_headers, abo_id).json()["error"] == "url_blocked" and http.calls == []


def test_redirect_to_private_ip_blocked(client, admin_headers, abo_id, http) -> None:
    async def h(request):
        return httpx.Response(302, headers={"location": "https://127.0.0.1/secret.ics"})

    http.handler = h
    j = refresh(client, admin_headers, abo_id).json()
    assert j["ok"] is False and j["error"] == "url_blocked"
    assert http.calls == [URL]                                       # der zweite Sprung wurde nie angefragt
    assert titles(abo_id) == []


def test_redirect_to_http_or_metadata_blocked(client, admin_headers, abo_id, http) -> None:
    for target, code in (("http://93.184.216.34/a.ics", "redirect_not_https"),
                         ("https://169.254.169.254/latest/meta-data", "url_blocked"),
                         ("file:///etc/passwd", "redirect_not_https")):
        async def h(request, target=target):
            return httpx.Response(302, headers={"location": target})

        http.handler = h
        assert refresh(client, admin_headers, abo_id).json()["error"] == code, target


def test_overlong_redirect_target_rejected(client, admin_headers, abo_id, http) -> None:
    async def h(request):
        return httpx.Response(302, headers={"location": "https://93.184.216.34/" + "a" * 3000})

    http.handler = h
    assert refresh(client, admin_headers, abo_id).json()["error"] == "redirect_invalid"
    assert http.calls == [URL]


def test_second_refresh_while_running_is_refused_and_nothing_lingers(monkeypatch, abo_id) -> None:
    import asyncio

    from backend import abo

    gate = asyncio.Event()

    async def slow(cid):
        await gate.wait()
        return {"ok": True}

    monkeypatch.setattr(abo, "_refresh_locked", slow)

    async def run():
        first = asyncio.create_task(abo.refresh_calendar(abo_id))
        await asyncio.sleep(0)
        try:                                             # ohne Sperre würde der zweite Aufruf warten statt ablehnen
            second = await asyncio.wait_for(abo.refresh_calendar(abo_id), 2)
        except asyncio.TimeoutError:
            second = "wartet"
        gate.set()
        return await first, second

    first, second = asyncio.run(run())
    assert first == {"ok": True} and second == {"ok": False, "error": "already_running"}
    assert abo._RUNNING == set()


def test_public_redirect_followed_but_limited(client, admin_headers, abo_id, http) -> None:
    async def good(request):
        if request.url.path == "/cal.ics":
            return httpx.Response(301, headers={"location": "/neu.ics"})
        return httpx.Response(200, content=cal("r"))

    http.handler = good
    assert refresh(client, admin_headers, abo_id).json()["ok"] is True and titles(abo_id) == ["r"]

    async def loop(request):
        return httpx.Response(302, headers={"location": "/again.ics"})

    http.handler = loop
    assert refresh(client, admin_headers, abo_id).json()["error"] == "too_many_redirects"


def test_gegenprobe_redirect_check_off_would_follow_internal(client, admin_headers, abo_id, http, monkeypatch) -> None:
    """Ohne Host-Prüfung bei jedem Sprung (Client und normalize_url des Ziels) käme die interne Antwort durch."""
    from backend import abo

    seen = []

    def lax(url: str, *, timeout: float):
        seen.append(url)

        async def go(request):
            if request.url.host == "93.184.216.34":
                return httpx.Response(302, headers={"location": "https://127.0.0.1/secret.ics"})
            return httpx.Response(200, content=cal("intern"))

        return httpx.AsyncClient(transport=httpx.MockTransport(go), follow_redirects=False)

    monkeypatch.setattr(abo, "safe_async_client", lax)
    real_normalize = abo.normalize_url
    monkeypatch.setattr(abo, "normalize_url", lambda u: u if "127.0.0.1" in u else real_normalize(u))
    assert refresh(client, admin_headers, abo_id).json()["ok"] is True and "https://127.0.0.1/secret.ics" in seen


def test_refresh_all_isolates_failures(client, admin_headers, abo_id, http) -> None:
    from backend import abo

    second = client.post(f"{PREFIX}/calendars", headers=admin_headers,
                         json={"name": "Zwei", "kind": "subscription", "url": "https://93.184.216.35/z.ics"}).json()["id"]

    async def h(request):
        if request.url.host.endswith(".35"):
            raise httpx.ConnectError("x", request=request)
        return httpx.Response(200, content=cal("a"))

    http.handler = h
    asyncio.run(abo.refresh_all())
    assert titles(abo_id) == ["a"] and titles(second) == []
    assert calendar(client, admin_headers, second)["last_error"] == "network_error"
    assert calendar(client, admin_headers, abo_id)["last_fetch"]


def test_abo_events_cannot_be_overwritten_by_local_upload(client, admin_headers, abo_id, http) -> None:
    http.handler = ok(cal("a"))
    refresh(client, admin_headers, abo_id)
    r = client.post(f"{PREFIX}/calendars/{abo_id}/import", headers=admin_headers,
                    files={"file": ("x.ics", cal("a"), "text/calendar")})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "subscription_read_only"


# ── Kleinkram 1: leerer, aber gültiger Feed löscht nichts ─────────────────────────────────────────────────────

def _count(cid):
    from hydrahive.db.connection import db

    with db() as conn:
        return conn.execute("SELECT COUNT(*) FROM module_familie_events WHERE calendar_id = ?", (cid,)).fetchone()[0]


def test_empty_feed_keeps_existing_events_and_shows_error(client, admin_headers, abo_id, http) -> None:
    http.handler = ok(cal("a", "b", "c"))
    first = refresh(client, admin_headers, abo_id).json()
    assert first["ok"] is True
    stand = calendar(client, admin_headers, abo_id)["last_fetch"]
    assert stand and _count(abo_id) == 3
    http.handler = ok(cal())                                           # gültiger Kalender ohne einen Termin
    j = refresh(client, admin_headers, abo_id).json()
    assert j["ok"] is False and j["error"] == "empty_source"
    assert titles(abo_id) == ["a", "b", "c"]                           # nichts gelöscht
    c = calendar(client, admin_headers, abo_id)
    assert c["last_error"] == "empty_source" and c["last_fetch"] == stand       # Stand NICHT erneuert
    http.handler = ok(cal("a", "b", "c"))                              # danach wieder ein normaler Feed → sauber
    j = refresh(client, admin_headers, abo_id).json()
    assert j["ok"] is True and j["error"] is None
    c = calendar(client, admin_headers, abo_id)
    assert c["last_error"] is None and c["last_fetch"] and titles(abo_id) == ["a", "b", "c"]


def test_empty_feed_without_existing_events_is_a_normal_success(client, admin_headers, abo_id, http) -> None:
    http.handler = ok(cal())
    j = refresh(client, admin_headers, abo_id).json()
    assert j["ok"] is True and j["error"] is None and j["entfernt"] == 0
    assert calendar(client, admin_headers, abo_id)["last_fetch"]


def test_feed_with_only_cancelled_or_broken_events_is_not_treated_as_empty(client, admin_headers, abo_id, http) -> None:
    """Nur „leer“ ist verdächtig. Ein Feed mit abgesagten Terminen (oder kaputten MIT UID) bleibt maßgeblich."""
    http.handler = ok(cal("a", "b"))
    refresh(client, admin_headers, abo_id)
    cancelled = "BEGIN:VEVENT\r\nUID:a\r\nDTSTART:20261201T100000Z\r\nSUMMARY:x\r\nSTATUS:CANCELLED\r\nEND:VEVENT\r\n"
    http.handler = ok(cal(extra=cancelled))
    j = refresh(client, admin_headers, abo_id).json()
    assert j["ok"] is True and titles(abo_id) == []                    # Quelle sagt ausdrücklich: abgesagt, b fehlt


def test_feed_with_only_broken_events_without_uid_keeps_existing(client, admin_headers, abo_id, http) -> None:
    # Review 1136527c: ohne lesbare UID weiß der Abgleich nicht, was weg ist – also nichts löschen.
    http.handler = ok(cal("a", "b"))
    refresh(client, admin_headers, abo_id)
    broken = "BEGIN:VEVENT\r\nDTSTART:20261201T100000Z\r\nSUMMARY:x\r\nEND:VEVENT\r\n"
    http.handler = ok(cal(extra=broken))
    j = refresh(client, admin_headers, abo_id).json()
    assert j["ok"] is False and j["error"] == "empty_source"
    assert sorted(titles(abo_id)) == ["a", "b"]


def test_gegenprobe_without_guard_empty_feed_wipes_everything(client, admin_headers, abo_id, http, monkeypatch) -> None:
    from backend import abo

    http.handler = ok(cal("a", "b", "c"))
    refresh(client, admin_headers, abo_id)
    monkeypatch.setattr(abo, "_is_empty", lambda parsed: False)
    http.handler = ok(cal())
    j = refresh(client, admin_headers, abo_id).json()
    assert j["ok"] is True and titles(abo_id) == []                    # ohne Schutz: alles gelöscht
