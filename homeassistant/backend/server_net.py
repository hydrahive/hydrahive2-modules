"""IP einer Bridge-VM finden: MAC in der Nachbartabelle des Hosts, notfalls Ping-Sweep.

Die VM bekommt ihre Adresse per DHCP vom Router; HydraHive kennt sie nicht
vorab. Der Host sieht die VM aber im selben Netz (Bridge) und kann ihre MAC
(deterministisch aus der vm_id) in `ip neigh` wiederfinden.
"""
from __future__ import annotations

import asyncio
import ipaddress
import re

# `ip neigh show dev br0` lässt "dev <if>" weg, `ip neigh show` (alle) nennt es -> beides akzeptieren.
_ENTRY = re.compile(r"^(?P<ip>\S+)(?:\s+dev\s+\S+)?\s+lladdr\s+(?P<mac>[0-9a-fA-F:]{17})\s+(?P<state>\S+)")
_BAD_STATES = {"FAILED", "INCOMPLETE"}


def mac_for(vm_id: str) -> str:
    """Identisch zu hydrahive.vms.qemu_args._mac_for (locally administered)."""
    h = vm_id.replace("-", "")[:6]
    return f"52:54:00:{h[0:2]}:{h[2:4]}:{h[4:6]}"


def parse_neighbors(output: str, mac: str) -> str | None:
    want = mac.lower()
    for line in output.splitlines():
        m = _ENTRY.match(line.strip())
        if not m or m["mac"].lower() != want or m["state"] in _BAD_STATES:
            continue
        if ":" in m["ip"]:  # IPv6 ignorieren
            continue
        return m["ip"]
    return None


def sweep_targets(cidr: str) -> list[str]:
    """Alle Hosts des lokalen Subnetzes ausser uns selbst. Nur /24 und kleiner."""
    iface = ipaddress.ip_interface(cidr)
    if iface.network.prefixlen < 24:
        return []
    return [str(h) for h in iface.network.hosts() if h != iface.ip]


def base_url(ip: str, port: int = 80) -> str:
    """HAOS bedient je nach Version Port 80 (HA 2026.12) oder 8123 — Port 80 ohne ":80" ausgeben."""
    return f"http://{ip}" if port == 80 else f"http://{ip}:{port}"


async def _run(*argv: str, timeout: float = 5.0) -> str:
    try:
        proc = await asyncio.create_subprocess_exec(
            *argv, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        return out.decode(errors="replace")
    except (TimeoutError, FileNotFoundError, OSError):
        return ""


async def host_cidr(bridge: str) -> str | None:
    out = await _run("ip", "-4", "-o", "addr", "show", "dev", bridge)
    m = re.search(r"inet\s+(\d+\.\d+\.\d+\.\d+/\d+)", out)
    return m.group(1) if m else None


async def neighbors(bridge: str) -> str:
    return await _run("ip", "neigh", "show", "dev", bridge)


async def sweep(bridge: str) -> None:
    """Kurzes Anpingen des lokalen Subnetzes, damit die Nachbartabelle die VM lernt."""
    cidr = await host_cidr(bridge)
    targets = sweep_targets(cidr) if cidr else []
    sem = asyncio.Semaphore(64)

    async def ping(ip: str) -> None:
        async with sem:
            await _run("ping", "-c", "1", "-W", "1", ip, timeout=3.0)

    await asyncio.gather(*(ping(ip) for ip in targets))


async def find_ip(mac: str, bridge: str, *, timeout: float = 300.0, interval: float = 10.0) -> str | None:
    loop = asyncio.get_running_loop()
    end = loop.time() + timeout
    n = 0
    while loop.time() < end:
        ip = parse_neighbors(await neighbors(bridge), mac)
        if ip:
            return ip
        if n % 2 == 1:  # jede zweite Runde aktiv suchen
            await sweep(bridge)
            ip = parse_neighbors(await neighbors(bridge), mac)
            if ip:
                return ip
        n += 1
        await asyncio.sleep(interval)
    return None
