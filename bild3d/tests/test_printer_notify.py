"""Vitrine-Meldungen des Druckers (Etappe 1, P5) – mit dem echten Mitschnitt des H3C vom 16.12.2026.

`tests/data/h3c_rec/`: `recorder.log` (alle 20 s ein pushall, 10:43:53–11:27:55, Druck `hh_halter2`) und die beiden
Reports beim Zustandswechsel (`rec_104353.json` RUNNING, `rec_112734.json` FINISH um 11:27:34) – auf die nötigen
Felder gekürzt, Seriennummer/IP/Kamera-URL entfernt. Geprüft wird die ganze Folge so, wie der Poller sie sieht:
genau EINE Karte „Drucker: hh_halter2 fertig“, keine Doppelmeldung, nach einem Neustart keine neue Karte.
"""
from __future__ import annotations

import asyncio
import json
import re
import uuid
from pathlib import Path

import pytest

from backend.printer import credentials, notify, poller, store

REC = Path(__file__).resolve().parent / "data" / "h3c_rec"
LINE = re.compile(r"^(\d\d:\d\d:\d\d) state=(\w+) pct=(\d+) rem=(\d+) layer=(\d+)/(\d+) err=(\d+) hms=\[\]$")
SPAGHETTI = {"attr": 0x0C000300, "code": 0x00030008}          # HMS 0C00_0300_0003_0008 „mögliche Spaghetti“
CANCEL = 0x0300400C


@pytest.fixture(autouse=True)
def _own_printer_rows():
    from hydrahive.db.connection import db

    with db() as conn:
        mark = int(conn.execute("SELECT COALESCE(MAX(rowid), 0) FROM module_bild3d_printers").fetchone()[0])
    yield
    with db() as conn:
        conn.execute("DELETE FROM module_bild3d_printers WHERE rowid > ?", (mark,))


@pytest.fixture
def posted(monkeypatch):
    cards: list[dict] = []
    monkeypatch.setattr(notify, "_post", lambda text, kind, title: cards.append({"text": text, "kind": kind, "title": title}))
    return cards


def _printer(name: str = "H3C") -> dict:
    owner = f"b3dnot-{uuid.uuid4().hex[:8]}"
    pid = store.create(owner=owner, owner_username=owner, name=name, host="192.168.1.50", serial="SN1")
    return store.get_owned(owner, pid)


def _fresh(p: dict) -> dict:
    return store.get_owned(p["owner"], p["id"])


def _recording() -> list[dict]:
    """Je Log-Zeile ein Report: Grundlage ist der echte Report des jeweiligen Zustands, die Zahlen aus der Zeile."""
    base = {"RUNNING": json.loads((REC / "rec_104353.json").read_text()),
            "FINISH": json.loads((REC / "rec_112734.json").read_text())}
    out = []
    for line in (REC / "recorder.log").read_text().splitlines():
        m = LINE.match(line)
        assert m, line
        _, state, pct, rem, layer, total, err = m.groups()
        r = json.loads(json.dumps(base[state]))
        r["print"].update(gcode_state=state, mc_percent=int(pct), mc_remaining_time=int(rem), layer_num=int(layer),
                          total_layer_num=int(total), print_error=int(err))
        out.append(r)
    return out


def _report(state: str = "RUNNING", *, err: int = 0, hms: list | None = None, job: str = "hh_halter2") -> dict:
    return {"print": {"gcode_state": state, "subtask_name": job, "print_error": err, "hms": hms or []}}


# --- echter Mitschnitt -------------------------------------------------------------------------------------------

def test_mitschnitt_ist_echt_und_enthaelt_genau_einen_uebergang_nach_finish():
    reports = _recording()
    states = [r["print"]["gcode_state"] for r in reports]
    assert len(reports) == 126 and states[0] == "RUNNING" and states[-1] == "FINISH"
    assert sum(1 for a, b in zip(states, states[1:]) if a != b) == 1
    raw = (REC / "rec_112734.json").read_text() + (REC / "recorder.log").read_text()
    assert "32XC" not in raw and "192.168" not in raw          # Seriennummer/IP sind aus der Fixture entfernt


def test_echter_finish_von_hh_halter2_gibt_genau_eine_karte(posted):
    p = _printer()
    for r in _recording():
        notify.check(_fresh(p), r)
    assert posted == [{"text": "Drucker: hh_halter2 fertig", "kind": "success", "title": "3D-Drucker H3C"}]
    assert json.loads(_fresh(p)["notified_json"]) == {"state": "FINISH", "job": "hh_halter2", "codes": []}


def test_nach_neustart_kein_zweites_fertig(posted):
    p = _printer()
    for r in _recording():
        notify.check(_fresh(p), r)
    posted.clear()
    finish = json.loads((REC / "rec_112734.json").read_text())
    for _ in range(3):                                      # Neustart: Prozess frisch, Stand kommt aus der DB
        notify.check(_fresh(p), finish)
    assert posted == []


def test_erster_blick_auf_drucker_meldet_nichts_auch_wenn_schon_fertig(posted):
    p = _printer()
    notify.check(_fresh(p), json.loads((REC / "rec_112734.json").read_text()))
    assert posted == []
    assert json.loads(_fresh(p)["notified_json"])["state"] == "FINISH"


def test_der_naechste_druck_wird_wieder_gemeldet(posted):
    p = _printer()
    for r in (_report("FINISH"), _report("RUNNING", job="teil2"), _report("FINISH", job="teil2")):
        notify.check(_fresh(p), r)
    assert [c["text"] for c in posted] == ["Drucker: teil2 fertig"]


# --- abgebrochen, Fehler, HMS ------------------------------------------------------------------------------------

def test_abbruch_0300400C_nur_einmal_auch_wenn_code_vor_failed_kommt(posted):
    p = _printer()
    for r in (_report("RUNNING"), _report("RUNNING", err=CANCEL), _report("FAILED", err=CANCEL),
              _report("FAILED", err=CANCEL), _report("IDLE")):
        notify.check(_fresh(p), r)
    assert posted == [{"text": "Drucker: hh_halter2 abgebrochen", "kind": "warning", "title": "3D-Drucker H3C"}]


def test_failed_mit_fehlertext_aus_hms_tabelle(posted):
    p = _printer()
    for r in (_report("RUNNING"), _report("FAILED", err=0x05024014)):
        notify.check(_fresh(p), r)
    assert len(posted) == 1 and posted[0]["kind"] == "error"
    assert posted[0]["text"].startswith("Drucker: hh_halter2 fehlgeschlagen – ")
    assert "Slice-Datei" in posted[0]["text"]                # echter Text zu 0502_4014 (Start am 16.12.)


def test_neue_hms_spaghetti_einmal_bis_sie_weg_ist_und_wiederkommt(posted):
    p = _printer()
    for r in (_report("RUNNING"), _report("RUNNING", hms=[SPAGHETTI]), _report("RUNNING", hms=[SPAGHETTI]),
              _report("RUNNING"), _report("RUNNING", hms=[SPAGHETTI])):
        notify.check(_fresh(p), r)
    assert len(posted) == 2
    assert all("Spaghetti" in c["text"] and c["text"].startswith("Drucker H3C: ") for c in posted)


def test_fehlender_zustand_ist_kein_uebergang(posted):
    p = _printer()
    for r in (_report("FINISH"), {"print": {"mc_percent": 100}}, _report("FINISH")):
        notify.check(_fresh(p), r)
    assert posted == []


def test_text_enthaelt_nie_seriennummer_ip_oder_code(posted):
    p = _printer()
    for r in (_report("RUNNING"), _report("RUNNING", hms=[SPAGHETTI]), _report("FAILED", err=0x05024014)):
        notify.check(_fresh(p), r)
    blob = json.dumps(posted)
    assert posted and "SN1" not in blob and "192.168.1.50" not in blob


# --- Anbindung an Poller und Vitrine -----------------------------------------------------------------------------

def test_poller_meldet_ueber_notify(monkeypatch, posted):
    p = _printer()
    credentials.set_access_code(p["owner_username"], p["id"], "192.168.1.50", "code-xyz")
    reports = iter([_report("RUNNING"), _report("FINISH")])

    async def fake(**_):
        return next(reports), None

    monkeypatch.setattr(poller.client, "fetch_status", fake)
    asyncio.run(poller.tick())
    asyncio.run(poller.tick())
    assert [c["text"] for c in posted] == ["Drucker: hh_halter2 fertig"]


def test_kaputte_vitrine_stoppt_den_poller_nicht(monkeypatch):
    p = _printer()

    def boom(*_a, **_k):
        raise OSError("disk voll")

    monkeypatch.setattr(notify, "_post", boom)
    notify.check(_fresh(p), _report("RUNNING"))
    assert notify.check(_fresh(p), _report("FINISH"))[0]["text"] == "Drucker: hh_halter2 fertig"   # kein Wurf
    assert json.loads(_fresh(p)["notified_json"])["state"] == "FINISH"   # gemerkt: keine Wiederholung


def test_karte_landet_als_datei_in_der_vitrine_inbox(monkeypatch, tmp_path):
    """Echter Weg über `renderer.inbox.post` des Moduls vitrine (liegt neben bild3d im Repo)."""
    import sys

    vitrine = Path(__file__).resolve().parents[2] / "vitrine"
    if not (vitrine / "renderer" / "inbox.py").is_file():
        pytest.skip("Modul vitrine nicht neben bild3d")
    monkeypatch.syspath_prepend(str(vitrine))
    from hydrahive.settings import settings
    monkeypatch.setattr(type(settings), "data_dir", property(lambda self: tmp_path), raising=False)
    sys.modules.pop("renderer.inbox", None)
    p = _printer()
    notify.check(_fresh(p), _report("RUNNING"))
    notify.check(_fresh(p), json.loads((REC / "rec_112734.json").read_text()))
    files = list((tmp_path / "vitrine" / "inbox").glob("*.json"))
    assert len(files) == 1
    card = json.loads(files[0].read_text())
    assert (card["text"], card["kind"], card["title"], card["source"]) == (
        "Drucker: hh_halter2 fertig", "success", "3D-Drucker H3C", "bild3d")
