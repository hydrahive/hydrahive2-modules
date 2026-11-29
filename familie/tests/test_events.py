"""Termine über die Routen: anlegen, ändern, löschen, Zeitraum, Serien mit Ausnahmen."""
from __future__ import annotations

import pytest
from conftest import PREFIX, USERS


@pytest.fixture
def family(client, admin_headers):
    """Admin, Mama und Oma (ohne Konto) sind Familie; ein Kalender 'Familie'. `fremd` ist nicht verknüpft."""
    ids = {}
    for key, name, user in (("admin", "Papa", USERS["admin"][0]), ("mama", "Mama", USERS["mama"][0]), ("oma", "Oma", None)):
        r = client.post(f"{PREFIX}/persons", headers=admin_headers,
                        json={"name": name, "color": {"admin": "#3366ff", "mama": "#ff8800", "oma": "#22aa66"}[key],
                              "user_id": user})
        assert r.status_code == 201, r.text
        ids[key] = r.json()["id"]
    cal = client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Familie", "color": "#888888"})
    ids["cal"] = cal.json()["id"]
    return ids


def _make(client, headers, family, **kw):
    body = {"calendar_id": family["cal"], "title": "Augenarzt", "start_local": "2026-12-01T10:00",
            "end_local": "2026-12-01T11:00", **kw}
    r = client.post(f"{PREFIX}/events", headers=headers, json=body)
    assert r.status_code == 201, r.text
    return r.json()


def _list(client, headers, von="2026-12-01", bis="2027-01-01", **params):
    r = client.get(f"{PREFIX}/events", headers=headers, params={"von": von, "bis": bis, **params})
    assert r.status_code == 200, r.text
    return r.json()["events"]


def test_create_timed_event_stores_utc_and_shows_wall_time(client, admin_headers, family) -> None:
    ev = _make(client, admin_headers, family, person_ids=[family["oma"], family["mama"]], location="Praxis")
    assert ev["start_utc"] == "2026-12-01T09:00:00Z" and ev["end_utc"] == "2026-12-01T10:00:00Z"   # Winter: UTC+1
    assert ev["start_local"] == "2026-12-01T10:00" and ev["tzid"] == "Europe/Berlin"
    assert {p["name"] for p in ev["persons"]} == {"Oma", "Mama"} and ev["mine"] is True


def test_summer_event_utc_offset(client, admin_headers, family) -> None:
    ev = _make(client, admin_headers, family, start_local="2027-07-01T23:00", end_local="2027-07-02T00:30")
    assert ev["start_utc"] == "2027-07-01T21:00:00Z"   # Sommerzeit UTC+2: 23 Uhr bleibt 23 Uhr Berliner Zeit
    assert _list(client, admin_headers, "2027-07-01", "2027-07-02")[0]["start_local"] == "2027-07-01T23:00"


def test_allday_event_and_multi_day_range(client, admin_headers, family) -> None:
    ev = _make(client, admin_headers, family, all_day=True, start_date="2026-12-24", end_date="2026-12-26",
               start_local=None, end_local=None, title="Weihnachten")
    assert ev["all_day"] is True and ev["start_date"] == "2026-12-24"
    assert [e["title"] for e in _list(client, admin_headers, "2026-12-26", "2026-12-27")] == ["Weihnachten"]
    assert _list(client, admin_headers, "2026-12-27", "2026-12-28") == []


def test_range_is_half_open(client, admin_headers, family) -> None:
    _make(client, admin_headers, family)           # 10:00–11:00 Berlin
    assert len(_list(client, admin_headers, "2026-12-01T10:30", "2026-12-01T12:00")) == 1   # läuft noch
    assert _list(client, admin_headers, "2026-12-01T11:00", "2026-12-01T12:00") == []       # Ende ist exklusiv
    assert _list(client, admin_headers, "2026-12-01T08:00", "2026-12-01T10:00") == []       # Beginn ist exklusiv als bis


@pytest.mark.parametrize("patch, code", [
    ({"end_local": "2026-12-01T09:00"}, "end_before_start"),
    ({"start_local": None, "end_local": None}, "time_required"),
    ({"tzid": "Mars/Olympus"}, "tzid_invalid"),
    ({"start_local": "2026-02-30T10:00", "end_local": "2026-02-30T11:00"}, "date_invalid"),
    ({"all_day": True, "start_date": "2026-12-02", "end_date": "2026-12-01", "start_local": None, "end_local": None},
     "end_before_start"),
    ({"all_day": True}, "time_conflict"),                     # Zeiten und ganztägig zugleich
    ({"person_ids": [99999]}, "person_not_found"),
    ({"calendar_id": 99999}, "calendar_not_found"),
    ({"rrule": "FREQ=HOURLY"}, "rrule_unsupported"),
])
def test_validation_errors(client, admin_headers, family, patch, code) -> None:
    body = {"calendar_id": family["cal"], "title": "X", "start_local": "2026-12-01T10:00",
            "end_local": "2026-12-01T11:00", **patch}
    r = client.post(f"{PREFIX}/events", headers=admin_headers, json=body)
    assert r.status_code in (400, 404), r.text
    assert r.json()["detail"]["code"] == code
    assert _list(client, admin_headers) == []


def test_bad_visibility_and_color_rejected(client, admin_headers, family) -> None:
    for patch in ({"visibility": "geheim"}, {"color": "blau"}, {"title": "  "}):
        body = {"calendar_id": family["cal"], "title": "X", "start_local": "2026-12-01T10:00",
                "end_local": "2026-12-01T11:00", **patch}
        assert client.post(f"{PREFIX}/events", headers=admin_headers, json=body).status_code == 422, patch


def test_filter_by_calendar_and_person(client, admin_headers, family) -> None:
    other = client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Schule"}).json()["id"]
    _make(client, admin_headers, family, title="Arzt", person_ids=[family["oma"]])
    _make(client, admin_headers, family, title="Elternabend", calendar_id=other, person_ids=[family["mama"]])
    assert {e["title"] for e in _list(client, admin_headers)} == {"Arzt", "Elternabend"}
    assert [e["title"] for e in _list(client, admin_headers, calendar_id=other)] == ["Elternabend"]
    assert [e["title"] for e in _list(client, admin_headers, person_id=family["oma"])] == ["Arzt"]


def test_display_color_falls_back_person_then_calendar(client, admin_headers, family) -> None:
    a = _make(client, admin_headers, family, person_ids=[family["oma"]])
    b = _make(client, admin_headers, family, title="Ohne Person")
    c = _make(client, admin_headers, family, title="Eigene Farbe", color="#ff0000", person_ids=[family["oma"]])
    assert (a["display_color"], b["display_color"], c["display_color"]) == ("#22aa66", "#888888", "#ff0000")


def test_update_and_delete_only_by_creator(client, admin_headers, mama_headers, family) -> None:
    ev = _make(client, admin_headers, family)
    r = client.put(f"{PREFIX}/events/{ev['id']}", headers=mama_headers, json={"title": "Hack"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "not_owner"      # sichtbar, aber nicht ihrer
    assert client.delete(f"{PREFIX}/events/{ev['id']}", headers=mama_headers).status_code == 403
    r = client.put(f"{PREFIX}/events/{ev['id']}", headers=admin_headers,
                   json={"title": "Zahnarzt", "start_local": "2026-12-02T08:00", "end_local": "2026-12-02T09:00",
                         "person_ids": [family["mama"]]})
    assert r.status_code == 200 and r.json()["title"] == "Zahnarzt" and r.json()["start_local"] == "2026-12-02T08:00"
    assert [p["name"] for p in r.json()["persons"]] == ["Mama"]
    assert client.delete(f"{PREFIX}/events/{ev['id']}", headers=admin_headers).status_code == 204
    assert client.get(f"{PREFIX}/events/{ev['id']}", headers=admin_headers).status_code == 404


def test_update_color_clear_and_rrule_clear(client, admin_headers, family) -> None:
    ev = _make(client, admin_headers, family, color="#ff0000", rrule="FREQ=DAILY;COUNT=3")
    r = client.put(f"{PREFIX}/events/{ev['id']}", headers=admin_headers, json={"clear_color": True, "clear_rrule": True})
    assert r.json()["color"] is None and r.json()["recurring"] is False
    assert len(_list(client, admin_headers)) == 1


def test_weekly_series_listing(client, admin_headers, family) -> None:
    _make(client, admin_headers, family, title="Turnen", start_local="2026-12-07T16:00", end_local="2026-12-07T17:00",
          rrule="FREQ=WEEKLY;BYDAY=MO,TH")
    got = _list(client, admin_headers, "2026-12-07", "2026-12-21")
    assert [e["start_local"] for e in got] == ["2026-12-07T16:00", "2026-12-10T16:00", "2026-12-14T16:00",
                                                "2026-12-17T16:00"][:4]
    assert all(e["recurring"] and e["occurrence_key"] for e in got)


def test_series_over_spring_dst_keeps_wall_time_in_api(client, admin_headers, family) -> None:
    _make(client, admin_headers, family, title="Täglich", start_local="2027-03-26T10:00", end_local="2027-03-26T11:00",
          rrule="FREQ=DAILY;COUNT=5")
    got = _list(client, admin_headers, "2027-03-26", "2027-04-02")
    assert [e["start_local"][11:] for e in got] == ["10:00"] * 5
    assert [e["start_utc"][11:16] for e in got] == ["09:00", "09:00", "08:00", "08:00", "08:00"]


def test_series_over_autumn_dst_keeps_wall_time_in_api(client, admin_headers, family) -> None:
    _make(client, admin_headers, family, title="Täglich", start_local="2027-10-29T10:00", end_local="2027-10-29T11:00",
          rrule="FREQ=DAILY;COUNT=4")
    got = _list(client, admin_headers, "2027-10-29", "2027-11-03")
    assert [e["start_local"][11:] for e in got] == ["10:00"] * 4
    assert [e["start_utc"][11:16] for e in got] == ["08:00", "08:00", "09:00", "09:00"]


def test_monthly_31st_and_last_day_in_api(client, admin_headers, family) -> None:
    _make(client, admin_headers, family, title="Monatsende", start_local="2027-01-31T09:00",
          end_local="2027-01-31T10:00", rrule="FREQ=MONTHLY;COUNT=4")
    _make(client, admin_headers, family, title="Letzter", start_local="2027-01-31T12:00",
          end_local="2027-01-31T13:00", rrule="FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=4")
    got = _list(client, admin_headers, "2027-01-01", "2027-06-01")
    assert [e["start_local"][:10] for e in got if e["title"] == "Monatsende"] == \
        ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]
    assert [e["start_local"][:10] for e in got if e["title"] == "Letzter"] == \
        ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]


def test_allday_series(client, admin_headers, family) -> None:
    _make(client, admin_headers, family, title="Müll", all_day=True, start_date="2026-12-07", end_date="2026-12-07",
          start_local=None, end_local=None, rrule="FREQ=WEEKLY;INTERVAL=2;UNTIL=20270101")
    got = _list(client, admin_headers, "2026-12-01", "2027-02-01")
    assert [e["start_date"] for e in got] == ["2026-12-07", "2026-12-21"]


def test_move_one_occurrence_keeps_series(client, admin_headers, family) -> None:
    ev = _make(client, admin_headers, family, title="Turnen", start_local="2026-12-07T16:00",
               end_local="2026-12-07T17:00", rrule="FREQ=WEEKLY;COUNT=3")
    key = _list(client, admin_headers, "2026-12-14", "2026-12-15")[0]["occurrence_key"]
    r = client.put(f"{PREFIX}/events/{ev['id']}/occurrences/{key}", headers=admin_headers,
                   json={"start_local": "2026-12-15T18:00", "end_local": "2026-12-15T19:00", "title": "Turnen (Halle)"})
    assert r.status_code == 200, r.text
    got = _list(client, admin_headers, "2026-12-01", "2027-01-31")
    assert [(e["start_local"], e["title"], e["moved"]) for e in got] == [
        ("2026-12-07T16:00", "Turnen", False),
        ("2026-12-15T18:00", "Turnen (Halle)", True),
        ("2026-12-21T16:00", "Turnen", False),
    ]
    # zurück zur Serie
    assert client.delete(f"{PREFIX}/events/{ev['id']}/occurrences/{key}", headers=admin_headers).status_code == 204
    assert [e["start_local"] for e in _list(client, admin_headers, "2026-12-01", "2027-01-31")][1] == "2026-12-14T16:00"


def test_cancel_one_occurrence(client, admin_headers, family) -> None:
    ev = _make(client, admin_headers, family, start_local="2026-12-07T16:00", end_local="2026-12-07T17:00",
               rrule="FREQ=WEEKLY;COUNT=3")
    key = _list(client, admin_headers, "2026-12-14", "2026-12-15")[0]["occurrence_key"]
    r = client.post(f"{PREFIX}/events/{ev['id']}/occurrences/{key}/cancel", headers=admin_headers)
    assert r.status_code == 200 and r.json()["cancelled"] is True
    assert [e["start_local"][:10] for e in _list(client, admin_headers, "2026-12-01", "2027-01-31")] == \
        ["2026-12-07", "2026-12-21"]
    assert len(_list(client, admin_headers, "2026-12-07", "2026-12-08")) == 1        # Serie lebt


def test_changing_series_time_reports_dropped_exceptions(client, admin_headers, family) -> None:
    """Review bf630da8 (sollte): Wer die Serie verschiebt, erfährt, dass Einzeländerungen weg sind."""
    ev = _make(client, admin_headers, family, start_local="2026-12-07T16:00", end_local="2026-12-07T17:00",
               rrule="FREQ=WEEKLY;COUNT=3")
    key = _list(client, admin_headers, "2026-12-14", "2026-12-15")[0]["occurrence_key"]
    client.post(f"{PREFIX}/events/{ev['id']}/occurrences/{key}/cancel", headers=admin_headers)
    r = client.put(f"{PREFIX}/events/{ev['id']}", headers=admin_headers, json={"title": "nur Titel"})
    assert r.json()["exceptions_dropped"] == 0
    r = client.put(f"{PREFIX}/events/{ev['id']}", headers=admin_headers,
                   json={"start_local": "2026-12-07T17:00", "end_local": "2026-12-07T18:00"})
    assert r.status_code == 200 and r.json()["exceptions_dropped"] == 1


def test_occurrence_checks(client, admin_headers, mama_headers, family) -> None:
    single = _make(client, admin_headers, family, title="Einmalig")
    ser = _make(client, admin_headers, family, title="Serie", start_local="2026-12-07T16:00",
                end_local="2026-12-07T17:00", rrule="FREQ=WEEKLY;COUNT=3")
    url = f"{PREFIX}/events/{ser['id']}/occurrences/2026-12-08T16:00:00"
    assert client.post(url + "/cancel", headers=admin_headers).status_code == 404          # kein Vorkommen an dem Tag
    assert client.post(f"{PREFIX}/events/{single['id']}/occurrences/2026-12-01T10:00:00/cancel",
                       headers=admin_headers).status_code == 409                            # keine Serie
    good = f"{PREFIX}/events/{ser['id']}/occurrences/2026-12-14T16:00:00/cancel"
    assert client.post(good, headers=mama_headers).status_code == 403                       # sichtbar, aber nicht ihrer
    assert client.post(good, headers=admin_headers).status_code == 200


def test_changing_time_of_series_drops_old_exceptions(client, admin_headers, family) -> None:
    ev = _make(client, admin_headers, family, start_local="2026-12-07T16:00", end_local="2026-12-07T17:00",
               rrule="FREQ=WEEKLY;COUNT=3")
    client.post(f"{PREFIX}/events/{ev['id']}/occurrences/2026-12-14T16:00:00/cancel", headers=admin_headers)
    client.put(f"{PREFIX}/events/{ev['id']}", headers=admin_headers,
               json={"start_local": "2026-12-07T17:00", "end_local": "2026-12-07T18:00"})
    assert len(_list(client, admin_headers, "2026-12-01", "2027-01-31")) == 3


def test_expansion_is_capped(client, admin_headers, family, monkeypatch) -> None:
    from backend import recurrence

    monkeypatch.setattr(recurrence, "MAX_OCCURRENCES", 30)
    _make(client, admin_headers, family, start_local="2026-12-01T10:00", end_local="2026-12-01T11:00",
          rrule="FREQ=DAILY")
    r = client.get(f"{PREFIX}/events", headers=admin_headers, params={"von": "2026-12-01", "bis": "2027-12-01"})
    assert len(r.json()["events"]) == 30 and r.json()["truncated"] is True


def test_range_validation(client, admin_headers, family) -> None:
    for von, bis, code in (("2026-12-02", "2026-12-01", "range_invalid"), ("kaputt", "2026-12-01", "range_invalid"),
                           ("2020-01-01", "2030-01-01", "range_too_large")):
        r = client.get(f"{PREFIX}/events", headers=admin_headers, params={"von": von, "bis": bis})
        assert r.status_code == 400 and r.json()["detail"]["code"] == code, (von, bis)
