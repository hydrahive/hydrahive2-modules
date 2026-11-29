from __future__ import annotations

from conftest import PREFIX, USERS


def _person(client, headers, **kw):
    body = {"name": "Oma", "color": "#ff8800", **kw}
    return client.post(f"{PREFIX}/persons", headers=headers, json=body)


def test_status_needs_login(client) -> None:
    assert client.get(f"{PREFIX}/status").status_code == 401


def test_admin_creates_person_without_account(client, admin_headers) -> None:
    r = _person(client, admin_headers)
    assert r.status_code == 201, r.text
    assert r.json()["name"] == "Oma" and r.json()["linked"] is False and r.json()["user_id"] is None


def test_non_admin_cannot_create_person(client, admin_headers, mama_headers) -> None:
    """Gegenprobe: derselbe Aufruf als Admin klappt (test_admin_creates_person_without_account)."""
    r = _person(client, mama_headers)
    assert r.status_code == 403
    assert r.json()["detail"]["code"] == "admin_only"
    assert client.get(f"{PREFIX}/persons", headers=admin_headers).json() == []


def test_non_admin_cannot_change_or_delete_person(client, admin_headers, mama_headers) -> None:
    pid = _person(client, admin_headers, user_id=USERS["mama"][0]).json()["id"]
    assert client.put(f"{PREFIX}/persons/{pid}", headers=mama_headers, json={"name": "X"}).status_code == 403
    assert client.delete(f"{PREFIX}/persons/{pid}", headers=mama_headers).status_code == 403
    # Gegenprobe: der Admin darf beides.
    assert client.put(f"{PREFIX}/persons/{pid}", headers=admin_headers, json={"name": "Mama"}).json()["name"] == "Mama"
    assert client.delete(f"{PREFIX}/persons/{pid}", headers=admin_headers).status_code == 204


def test_whoami_unlinked_gets_hint(client, fremd_headers) -> None:
    body = client.get(f"{PREFIX}/me", headers=fremd_headers).json()
    assert body["linked"] is False and body["hinweis"] == "nicht_verknuepft" and body["person"] is None


def test_whoami_linked_returns_person(client, admin_headers, mama_headers) -> None:
    _person(client, admin_headers, name="Mama", user_id=USERS["mama"][0])
    body = client.get(f"{PREFIX}/me", headers=mama_headers).json()
    assert body["linked"] is True and body["hinweis"] is None and body["person"]["name"] == "Mama"
    assert body["person"]["username"] == "mama"
    assert body["timezone"] == "Europe/Berlin"


def test_whoami_unlinked_also_gets_family_timezone(client, fremd_headers) -> None:
    # Die Oberfläche rechnet „heute“ und die Jetzt-Linie in dieser Zone (Review 7712a7bf).
    assert client.get(f"{PREFIX}/me", headers=fremd_headers).json()["timezone"] == "Europe/Berlin"


def test_unlinked_user_gets_no_data(client, admin_headers, mama_headers, fremd_headers) -> None:
    _person(client, admin_headers, name="Mama", user_id=USERS["mama"][0])
    client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Familie"})
    for path in ("persons", "calendars"):
        r = client.get(f"{PREFIX}/{path}", headers=fremd_headers)
        assert r.status_code == 403 and r.json()["detail"]["code"] == "nicht_verknuepft", path
        # Gegenprobe: die verknüpfte Person sieht dieselben Listen.
        assert client.get(f"{PREFIX}/{path}", headers=mama_headers).status_code == 200, path


def test_one_account_only_one_person(client, admin_headers) -> None:
    assert _person(client, admin_headers, user_id=USERS["mama"][0]).status_code == 201
    r = _person(client, admin_headers, name="Zweite", user_id=USERS["mama"][0])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "user_already_linked"


def test_unknown_account_and_bad_color_rejected(client, admin_headers) -> None:
    assert _person(client, admin_headers, user_id="gibt-es-nicht").status_code == 400
    assert _person(client, admin_headers, color="rot").status_code == 422


def test_link_and_unlink_by_admin(client, admin_headers, mama_headers) -> None:
    pid = _person(client, admin_headers, name="Mama").json()["id"]
    assert client.get(f"{PREFIX}/me", headers=mama_headers).json()["linked"] is False
    client.put(f"{PREFIX}/persons/{pid}", headers=admin_headers, json={"user_id": USERS["mama"][0]})
    assert client.get(f"{PREFIX}/me", headers=mama_headers).json()["linked"] is True
    client.put(f"{PREFIX}/persons/{pid}", headers=admin_headers, json={"unlink": True})
    assert client.get(f"{PREFIX}/me", headers=mama_headers).json()["linked"] is False
