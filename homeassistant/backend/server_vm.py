"""Duenner Adapter zum VM-System des Kerns (hydrahive.vms).

Das Modul baut keine eigene Virtualisierung: es legt eine ganz normale VM an,
die der Nutzer auch im VM-Bereich sieht (VNC-Konsole, Snapshots, Loeschen).
Alle Kern-Zugriffe laufen hier durch — in Tests wird nur dieses Modul ersetzt.
"""
from __future__ import annotations

import asyncio
import dataclasses
import shutil
from pathlib import Path

VM_NAME = "homeassistant"
CPU = 2
RAM_MB = 4096
DISK_GB = 32
NEED_DISK_GB = 40   # VM-Platte + Image-Cache + Puffer


class VMError(RuntimeError):
    def __init__(self, code: str, **params):
        super().__init__(f"{code}: {params}")
        self.code = code
        self.params = params


def _core():
    """Kern-Module erst bei Gebrauch laden; zu alter Kern -> klare Meldung."""
    try:
        from hydrahive.vms import db as vmdb
        from hydrahive.vms import disk as vmdisk
        from hydrahive.vms import firmware as vmfw
        from hydrahive.vms import lifecycle
        from hydrahive.vms import preflight as vmpre
        from hydrahive.vms.models import VM
    except ImportError as exc:
        raise VMError("ha_core_too_old") from exc
    if "firmware" not in {f.name for f in dataclasses.fields(VM)}:
        raise VMError("ha_core_too_old")
    return vmdb, vmdisk, vmfw, lifecycle, vmpre


def preflight() -> dict:
    _, _, _, _, vmpre = _core()
    return vmpre.run_preflight(need_disk_gb=NEED_DISK_GB, need_ram_mb=RAM_MB,
                               need_uefi=True, network_mode="bridged", require_kvm=True)


def cache_dir() -> Path:
    from hydrahive.settings import settings
    return settings.data_dir / "homeassistant" / "image-cache"


def mac_for(vm_id: str) -> str:
    from hydrahive.vms.qemu_args import _mac_for
    return _mac_for(vm_id)


def bridge() -> str:
    from hydrahive.settings import settings
    return settings.vms_bridge


async def create(owner: str, image: Path) -> str:
    """Legt die VM an (UEFI, Bridge) und kopiert das Image als ihre Platte."""
    vmdb, vmdisk, _, _, _ = _core()
    from hydrahive.db.connection import db
    from hydrahive.settings import settings

    name = VM_NAME
    n = 1
    while vmdb.name_taken(owner, name):
        n += 1
        name = f"{VM_NAME}{n}"
    vm = vmdb.create_vm(
        owner=owner, name=name, description="Home Assistant OS (vom Modul bereitgestellt)",
        cpu=CPU, ram_mb=RAM_MB, disk_gb=DISK_GB, qcow2_path="",
        network_mode="bridged", disk_interface="virtio", machine_type="q35",
        network_device="virtio-net-pci", firmware="uefi")
    target = vmdisk.disk_path_for(vm.vm_id)
    try:
        settings.vms_disks_dir.mkdir(parents=True, exist_ok=True)
        await asyncio.to_thread(shutil.copyfile, image, target)
        with db() as conn:
            conn.execute("UPDATE vms SET qcow2_path = ? WHERE vm_id = ?", (str(target), vm.vm_id))
    except OSError as exc:
        vmdb.delete_vm(vm.vm_id)
        target.unlink(missing_ok=True)
        raise VMError("ha_vm_disk_failed", reason=str(exc)[:120]) from exc
    return vm.vm_id


async def start(vm_id: str) -> None:
    _, _, _, lifecycle, _ = _core()
    try:
        await lifecycle.start(vm_id)
    except lifecycle.VMLifecycleError as exc:
        raise VMError(exc.code, **exc.params) from exc


async def stop(vm_id: str, *, hard: bool = False) -> None:
    _, _, _, lifecycle, _ = _core()
    try:
        await lifecycle.shutdown(vm_id, hard=hard)
    except lifecycle.VMLifecycleError as exc:
        raise VMError(exc.code, **exc.params) from exc


def state(vm_id: str) -> str | None:
    """actual_state der VM oder None, wenn sie nicht (mehr) existiert."""
    vmdb, *_ = _core()
    vm = vmdb.get_vm(vm_id)
    return vm.actual_state if vm else None


async def delete(vm_id: str) -> None:
    vmdb, vmdisk, vmfw, lifecycle, _ = _core()
    vm = vmdb.get_vm(vm_id)
    if vm is None:
        return
    if vm.actual_state in ("running", "starting", "stopping"):
        await lifecycle.shutdown(vm_id, hard=True)
    vmdisk.remove_qcow2(vm_id)
    vmfw.remove_nvram(vm_id)
    vmdb.delete_vm(vm_id)
