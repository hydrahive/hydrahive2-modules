"""Fehlercodes der 3D-Werkstatt. Jeder Fehler hat einen festen Code und einen deutschen Satz, der sagt, was zu tun ist."""
from __future__ import annotations

TEXTS: dict[str, str] = {
    "bild3d_no_backend": (
        "Es ist kein 3D-Backend eingerichtet. Ein Admin muss auf dem GPU-Rechner die lokale Medien-Runtime (ComfyUI) "
        "einrichten und das 3D-Modell freigeben. Ein Anbieter in der Cloud wird nie genutzt."),
    # Nur vorgesehen: ausgelöst wird er erst von der Nachbearbeitung (E1b), die `gltfpack` über `node` aufruft.
    "bild3d_node_missing": (
        "`node` fehlt auf diesem Server, deshalb kann das Modell nicht verkleinert werden. Ein Admin muss Node.js "
        "installieren. Ohne die Verkleinerung wird kein Modell abgelegt."),
    "bild3d_model_missing": (
        "Das 3D-Modell fehlt auf dem GPU-Rechner. Es wird nicht automatisch geladen: Ein Admin muss es erst nach "
        "Bestätigung von Größe und Lizenz bereitstellen."),
    "bild3d_backend_unreachable": (
        "Der GPU-Rechner (ComfyUI) ist nicht erreichbar oder antwortet mit einem Fehler. Ein Admin muss prüfen, ob die "
        "lokale Medien-Runtime läuft. Der Auftrag kann danach neu gestartet werden."),
    "bild3d_backend_not_local": (
        "Das eingetragene 3D-Backend ist nicht lokal (erlaubt ist nur http://127.0.0.1 oder http://localhost). "
        "Ein Auftrag verlässt nie den eigenen Rechner."),
    "bild3d_bad_path": "Der Pfad ist nicht erlaubt. Erlaubt sind nur normale Dateien im eigenen Workspace, ohne `..` und ohne Symlinks.",
    "bild3d_bad_image": "Das Bild ist nicht brauchbar. Erlaubt sind PNG, JPEG und WebP bis 20 MB und 8192 Pixel je Seite.",
    "bild3d_bad_input": "Eine Eingabe ist ungültig.",
    "bild3d_queue_full": "Es warten schon zu viele Aufträge von dir. Warte, bis einer fertig ist, oder brich einen ab.",
    "bild3d_job_not_found": "Diesen Auftrag gibt es nicht (in diesem Workspace).",
    "bild3d_cannot_cancel": "Dieser Auftrag ist schon beendet und lässt sich nicht mehr abbrechen.",
    "bild3d_timeout": "Der Auftrag hat das Zeitlimit überschritten und wurde abgebrochen.",
    "bild3d_backend_lost": "Das Backend kennt den Auftrag nicht mehr oder antwortet nicht. Bitte den Auftrag neu starten.",
    "bild3d_backend_error": "Das Backend hat den Auftrag mit einem Fehler beendet.",
    "bild3d_interrupted": "Der Auftrag wurde durch einen Neustart unterbrochen. Bitte neu starten.",
    "bild3d_post_failed": "Das Ergebnis konnte nicht abgelegt werden.",
    "bild3d_blender_missing": (
        "Blender ist nicht installiert oder die Sandbox fehlt, deshalb kann das Modell nicht druckfertig gemacht "
        "werden. Ein Admin muss im System-Fenster unter Erweiterungen „3D / Blender“ einrichten."),
    "bild3d_print_failed": "Das Druckfertigmachen ist fehlgeschlagen.",
    "bild3d_forbidden": "Die 3D-Werkstatt ist für dich nicht freigegeben (nur Admins, oder per Freigabe).",
    "bild3d_user_unknown": "Der Nutzer des Laufs ist unbekannt.",
}

CODES = frozenset(TEXTS)


class Bild3dError(Exception):
    """Ein Fehler mit festem Code; `detail` ist ein kurzer Zusatz (nie ein Pfad außerhalb des Workspace)."""

    def __init__(self, code: str, detail: str = "") -> None:
        assert code in CODES, code
        self.code = code
        self.detail = detail
        super().__init__(f"{code}: {detail}" if detail else code)

    def text(self) -> str:
        base = TEXTS[self.code]
        return f"{base} ({self.detail})" if self.detail else base
