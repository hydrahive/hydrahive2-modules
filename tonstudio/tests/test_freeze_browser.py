"""C1: Eingefrorene Spuren im echten Browser – klingen wie der Synthesizer und folgen Transport und Kanalzug."""
from __future__ import annotations

from pathlib import Path

import pytest
from test_engine_browser import browser, chromium, port, seite  # noqa: F401 - Fixtures


@pytest.mark.parametrize("ab", [0, 1920], ids=["ganz", "mitten-im-song"])
def test_eingefroren_klingt_wie_der_synthesizer(seite, ab):  # noqa: F811
    o = seite(path="freeze").evaluate(f"run.vergleich({ab})")
    print()
    for n in o["noten"]:
        print({k: round(v, 3) if isinstance(v, float) else v for k, v in n.items()})
    assert o["gesendet"][0] >= len(o["noten"]) and o["gesendet"][1] == 0, "eingefroren geht keine Note an den Synthesizer"
    for n in o["noten"]:
        assert abs(n["ms"]) < 3.1 and abs(n["msRender"]) < 1, f"Einsatz verschoben: {n}"
        assert abs(n["db"]) < 0.5 and abs(n["seite"]) < 0.5, f"anderer Pegel oder andere Seite: {n}"
        assert n["gleich"] > 0.99, f"klingt anders als der Render: {n}"


def test_loop_ohne_luecke(seite):  # noqa: F811
    o = seite(path="freeze").evaluate("run.loop()")
    print("\n", o)
    assert min(o["luecke"]) > 0.5
    assert all(abs(v["ms"]) < 0.1 and v["gleich"] > 0.99 for v in o["versatz"])


@pytest.mark.parametrize("womit", ["stop", "panic"])
def test_springen_und_danach_still(seite, womit):  # noqa: F811
    o = seite(path="freeze").evaluate(f"run.springen('{womit}')")
    print("\n", o)
    assert 0.05 < o["neu"] < 0.2 and abs(o["lage"]["ms"]) < 3 and o["lage"]["gleich"] > 0.98
    assert o["vorher"] > 0.01 and -0.05 < o["still"] < 0.05 and o["state"] == "stopped"


def test_kanalzug_wirkt_weiter(seite):  # noqa: F811
    o = seite(path="freeze").evaluate("run.kanalzug()")
    print("\n", o)
    leiser, links, stumm, solo, wieder = o["stufen"]
    assert leiser == pytest.approx([-12, -12], abs=0.7)
    assert links[0] > 1 and links[1] < -60
    assert max(*stumm, *solo) < -60
    assert wieder == pytest.approx([0, 0], abs=0.7)


def test_auftauen_einfrieren_und_tempo_im_lauf(seite):  # noqa: F811
    o = seite(path="freeze").evaluate("run.wechsel()")
    print("\n", o)
    zu, offen, wieder_zu, neues_tempo, neu_gerechnet = o["stand"]
    assert zu == 0 and offen >= 3 and wieder_zu <= 1 and neues_tempo >= 4 and neu_gerechnet <= 2
    assert max(o["fenster"]) - min(o["fenster"]) < 8, "nirgends ein Loch"
    assert abs(o["lage"]["ms"]) < 5 and o["lage"]["gleich"] > 0.9, "im neuen Tempo an der richtigen Stelle"


def _renderer_mb(browser) -> float:  # noqa: F811
    """Arbeitsspeicher des größten Seiten-Prozesses dieses Browsers"""
    session = browser.new_browser_cdp_session()
    pids = [p["id"] for p in session.send("SystemInfo.getProcessInfo")["processInfo"] if p["type"] == "renderer"]
    session.detach()
    try:
        return max(int(line.split()[1]) for pid in pids for line in Path(f"/proc/{pid}/status").read_text().splitlines()
                   if line.startswith("VmRSS")) / 1024
    except FileNotFoundError:
        pytest.skip("Prozessspeicher gibt es nur unter Linux")


def test_verworfener_klang_gibt_den_speicher_frei(seite, browser):  # noqa: F811
    page = seite(path="freeze")
    mb = []
    for _ in range(6):
        page.evaluate("run.messen(1).then(() => { behalten = null })")
        mb.append(round(_renderer_mb(browser)))
    print("\n", mb)
    assert max(mb[2:]) - mb[1] < 150, "Jeder Lauf ließ früher rund 120 MB liegen"
