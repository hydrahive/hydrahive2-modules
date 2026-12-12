"""IP der VM finden: MAC in ARP/Nachbartabelle; Bridge-Modus braucht Probe, NAT-Modus nicht."""
from __future__ import annotations

from backend import server_net as net

MAC = "52:54:00:aa:bb:cc"


def test_mac_is_stable_and_locally_administered():
    m = net.mac_for("019f0000-1111-7222-8333-444455556666")
    assert m == net.mac_for("019f0000-1111-7222-8333-444455556666")
    assert m.startswith("52:54:00:") and len(m) == 17


def test_parse_neighbors_finds_ip():
    out = "192.168.178.50 dev br0 lladdr 52:54:00:aa:bb:cc REACHABLE\n192.168.178.9 dev br0 lladdr 11:22:33:44:55:66 STALE\n"
    assert net.parse_neighbors(out, MAC) == "192.168.178.50"


def test_parse_neighbors_format_without_dev():
    """Echtes Format von `ip neigh show dev br0` (gefunden im E2E-Lauf 12.12.2026): ohne "dev"."""
    out = "192.168.178.52 lladdr 52:54:00:01:a2:67 STALE \n192.168.178.4 lladdr f4:b5:20:50:f4:2b STALE \n"
    assert net.parse_neighbors(out, "52:54:00:01:a2:67") == "192.168.178.52"


def test_parse_neighbors_case_insensitive_and_ignores_failed():
    out = "10.0.0.5 dev br0 lladdr 52:54:00:AA:BB:CC FAILED\n10.0.0.6 dev br0 lladdr 52:54:00:AA:BB:CC STALE\n"
    assert net.parse_neighbors(out, MAC) == "10.0.0.6"


def test_parse_neighbors_ignores_ipv6():
    out = "fe80::1 dev br0 lladdr 52:54:00:aa:bb:cc STALE\n"
    assert net.parse_neighbors(out, MAC) is None


def test_parse_neighbors_none():
    assert net.parse_neighbors("", MAC) is None


def test_sweep_targets_are_only_local_subnet():
    t = net.sweep_targets("192.168.178.2/24")
    assert "192.168.178.50" in t and "192.168.178.2" not in t
    assert len(t) == 253
    # grosse Netze werden nicht komplett abgeklopft
    assert net.sweep_targets("10.0.0.5/16") == []


def test_base_url():
    assert net.base_url("192.168.178.50", 8123) == "http://192.168.178.50:8123"
    # HAOS 18.x / HA 2026.12 bedient Port 80 (E2E 12.12.2026): ohne ":80" ausgeben
    assert net.base_url("192.168.178.50", 80) == "http://192.168.178.50"
