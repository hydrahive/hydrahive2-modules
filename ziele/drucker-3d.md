# Zieldokument: 3D-Druck mit dem Bambu Lab H3C – Ausbau des Moduls `bild3d` („3D-Werkstatt“)

> **Status:** gültig – Etappe 1 als bild3d 0.8.0 gemergt (#519). **Ab 16.12. 20:20: Modul „komplett fertig“ (Till), Reihenfolge Stufe 1→5 aus `drucker-3d-maximal.md`, eigene Drucker-Seite, alle Materialien.** Neue Abnahme-Punkte §10 (DA1…DF23).
> **Verbindlich für:** jeden Auftrag am Drucker-/Druck-Teil des Moduls `bild3d` in `hydrahive2-modules`.
> **Korrektur 16.12. 10:40 (Buddy):** Es gibt **kein** neues Modul `druckwerkstatt`. `bild3d` 0.7.1 (live) hat schon einen
> Drucker-Teil (`backend/printer/`, Etappe S4 aus `ziele/bild3d-studio.md`). Dieses Dokument **ergänzt S4** um alles, was am
> echten H3C gemessen wurde, und um Slicen/Erzeugen. Doppelbau wäre ein Anti-Ziel.
> **Regel:** Fertig ist eine Etappe erst, wenn ihre Abnahme-Punkte **an Tills echtem Drucker** erfüllt sind.
> Grüne Tests allein zählen nicht.

## 1. Zielbild (Till, 16.12.2026)

HydraHive soll mit dem 3D-Drucker **alles in einem Aufwasch** können: den Drucker **überwachen und steuern** und
Drucke **aus HydraHive heraus entstehen lassen**, also Idee/Bild/Maße → 3D-Modell → slicen → an den Drucker → drucken →
überwachen → Zeitraffer. Alles **lokal**, ohne Bambu-Cloud (Ansatz A, von Till gewählt).

## 2. Ausgangslage (alles am 16.12.2026 an echter Hardware geprüft, Testcode in `_work/bambu/`)

| Baustein | Ergebnis | Beleg |
|---|---|---|
| Drucker | Bambu Lab H3C, `192.168.178.204`, SN `32XC9B06B692100529`, LAN-Modus + **Developer-LAN-Modus an** (Till, 16.12. 10:13), **keine SD-Karte** | TLS-Zertifikat, MQTT |
| MQTT lesen (8883, TLS, `bblp` + Access Code) | ✅ `pushall` liefert 102 Felder: Zustand, %, Restzeit, Schicht, Temperaturen, Lüfter, AMS 3H (9 Slots, Typ/Farbe/Rest-%), HMS-Fehler, xcam-KI-Überwachung, Licht, Firmware je Werkzeug | `_work/bambu/probe.py`, `report.json` |
| Kamera (RTSPS 322, `/streaming/live/1`) | ✅ ffmpeg holt ein Standbild in 1680×1080 | `_work/bambu/frame.jpg` |
| FTPS (990, vsFTPd 3.0.5) | ❌ für Upload unbrauchbar ohne SD: Login klappt, `STOR` → `553 Could not create file` | `ftp_up.py` |
| **Datei-Tunnel TCP :6000** (TLS, Login `bblp`+Code) | ✅ **Upload ohne SD-Karte** in den internen Speicher (`storage:"emmc"` → `/userdata/model/history/<name>`): 434 KB in 0,12 s, `result 0`; `REQUEST_MEDIA_ABILITY` meldet `storage:[emmc,udisk]`, `allow_internal_model_download:true`; `LIST_INFO type:model` listet die Dateien (auch Tills eigene Drucke) | `_work/bambu/t6000.py` (eigener Code nach Protokollbeschreibung) |
| MQTT steuern | ✅ mit Developer-LAN-Modus: `system.ledctrl` Kammerlicht aus/an → `result: success`, `lights_report` folgt. Druckstart (`print.project_file`) **nicht** getestet – braucht Tills Ja | `_work/bambu/ctrl.py` |
| CAD-Sandbox ohne Incus | ✅ `bwrap` 0.11.1 (vorhanden): `--unshare-all` → kein Netz; nur eigenes venv + Ausgabeordner sichtbar, übrige Workspaces/`/srv` unsichtbar; CadQuery-Halter läuft darin | Test 16.12. |
| Slicer | ✅ BambuStudio v02.09.02.65 (AGPL, AppImage) läuft **headless per CLI** mit H3C-Profilen: STL → `.gcode.3mf` in < 1 s (Halter 50 min, Axolotl 1 h 7 min geschätzt) | `_work/bambu/slicer/` |
| CadQuery (Apache-2.0) | ✅ parametrischer Wandhalter per Python → STL, maßgenau | `_work/bambu/cad/halter.py` |
| TRELLIS-image-large (MIT) | ✅ auf RTX 5060 Ti: **17,5 s** Generierung, **Spitze 10,7 GB VRAM**, Laden 86 s (erstmalig mit Download), Mesh wasserdicht. Qualität: Pose und Grundform stimmen, feine Teile (Kiemen, Zehen) klumpig/verschmolzen, Oberfläche körnig. **Als Figur mit Stützen druckbar, aber nur mit Nachbearbeitung schön** | `generated/trellis-axolotl-test2.jpg` |

**Stolpersteine aus dem Test (müssen in Installer/Code):**
1. BambuStudio braucht die Systempakete `libwebkit2gtk-4.1-0`, `libjavascriptcoregtk-4.1-0`, `libenchant-2-2`
   (im Test nur nach `_work/` entpackt). Dazu `XDG_RUNTIME_DIR` setzen, eigenes `HOME`.
   **`--outputdir` und `--export-3mf` nicht doppelt verschachteln** (der 3MF-Name ist relativ zu outputdir).
2. RTX 5060 Ti = Blackwell `sm_120`: PyTorch **2.7.1+cu128** (ältere Wheels kennen sm_120 nicht).
3. xformers 0.0.31: Der FA3-„Hopper“-Kernel stürzt auf sm_120 ab (`invalid argument`) → **Cutlass-Kernel erzwingen**
   (`_work/bambu/trellis/xfpatch.py`). `ATTN_BACKEND=xformers`, `SPCONV_ALGO=native`, `spconv-cu126`.
4. TRELLIS importiert `kaolin` (nur `check_tensor`) → Stub reicht; `open3d` wird beim Import geladen → installieren.
5. Alle Caches (`TORCH_HOME`, `HF_HOME`, `U2NET_HOME`, `XDG_CACHE_HOME`, uv) auf beschreibbare Modul-Pfade legen,
   `/home/hydrahive/.cache` ist schreibgeschützt.
6. **nvdiffrast NICHT verwenden:** NVIDIA-Lizenz „non-commercially … research or evaluation purposes only“.
   Wird nur fürs Textur-Backen (`to_glb`) gebraucht; der Mesh-Weg kommt ohne aus (geprüft: nicht geladen).
   Damit entfallen auch CUDA-Toolkit/nvcc, gcc 14 und der glibc-2.42-Patch aus dem Test.
7. Ausrichtung: TRELLIS liefert Y-oben; für den Druck **−90° um X** drehen, auf Höhe skalieren, auf Z=0 setzen.


**Druckstart – Erkenntnisse aus dem echten Start (16.12.2026, `_work/bambu/start_print.py`):**
8. **Profile mit `include` auflösen:** Das H3C-Maschinenprofil holt Start-/End-/Wechsel-G-Code über `"include": [... template ...]`.
   Die BambuStudio-CLI löst das beim Laden über `--load-settings` **nicht** auf → G-Code ohne Startblock → der Drucker
   bricht sofort mit `print_error 0x05024014` „Die Slice-Datei ist unvollständig“ ab. Lösung: Maschinenprofil vorher
   selbst zusammenführen (Templates einsetzen, `name` = System-Name, `from: system`). Prüfen: `machine: H3C start` im G-Code.
9. **Filamentprofil voll aufgelöst** übergeben (sonst `filament_ids` leer, `T65535`-Warnung); Farbe/Platte als Override.
10. **Kompatibilität:** Ein eigenes Prozessprofil wird nur akzeptiert, wenn `compatible_printers` den **System**-Druckernamen
    enthält; sicherster Weg: System-Prozessprofil unverändert + `curr_bed_type` im Maschinenprofil überschreiben.
11. **Platte** aus MQTT (`device.plate.cur_id`, bei Till `P0103` = Textured PEI) übernehmen, sonst Default „Cool Plate“.
12. `slice_info.config` → `printer_model_id` auf `N10` setzen (wie BambuStudio-GUI); MD5-Datei des G-Codes bleibt gültig.
13. **Startbefehl:** MQTT `print.project_file` mit `url: "brtc://emmc/<name>"`, `file: <name>`, `md5: "from_sd_card"`,
    `param: "Metadata/plate_1.gcode"`, `use_ams: true`, `ams_mapping: [36]` (Tray-Index AMS-3H: 28+slot? – H3C meldete
    `tray_now 8` korrekt), `ams_mapping2: [{"ams_id":32,"slot_id":8}]`, `bed_type` passend. Antwort `result: SUCCESS`,
    danach `gcode_state` PREPARE → RUNNING. Quelle der Feldnamen: open-bamboo-networking `src/print_job.cpp` (nur gelesen).

**Frühere Erfahrung (16.10.2026):** TripoSR auf der alten Quadro P2200 lief, war aber zu grob; feine Teile (Brille)
verschmolzen; die gedruckte Hydra wurde am Ende aus Einzelteilen zusammengesetzt. Lehre: Bild→3D ist für **Figuren**,
für **Funktionsteile** ist CAD-Code verlässlicher.


## 2a. Was `bild3d` 0.7.1 schon hat (origin/main, f36e0516) – wiederverwenden, nicht neu bauen
| Teil | Datei | Stand gegen den echten H3C |
|---|---|---|
| Eigener MQTT-3.1.1-Client (asyncio+ssl, **kein paho nötig**), TLS-Pinning, Netz-Schutz (nur privates Netz) | `printer/mqtt.py`, `mqtt_wire.py`, `tls_pin.py`, `net_guard.py` | passt zu P2/P4 |
| Drucker anlegen, Zugangscode im Kern-Credential-Store | `printer/store.py`, `credentials.py`, `routes.py` | P1 (Anlegen nur per API/Agent, keine Maske) |
| Poller alle 30 s, `summarize()` (Temperaturen, %, Restzeit, Schicht, AMS roh) | `printer/poller.py`, `client.py` | P2 teilweise (kein Dauer-Abo, Kammer/HMS fehlen) |
| Werkzeuge `printer_list`, `printer_status`, `printer_upload` (Capability `bild3d.printer`) | `printer/tools.py` | P6 teilweise |
| Upload über **FTPS 990** | `printer/ftps.py` | **❌ am H3C ohne SD (553)** → auf **:6000** umstellen |
| Druckstart nur mit `confirm=true` (Route), `url: ftp:///…` | `routes.py`, `client.start_print` | **❌ URL falsch für emmc** → `brtc://emmc/<name>`, AMS-Mapping, Platte |
| Pause/Weiter/Stop | `client.py` | ungetestet am Gerät |
| Reiter „Drucker“ (nur lesen) | `frontend/studio/PrinterTab.tsx` | vorhanden |
| **Fehlt:** Kamerabild, Meldungen (Vitrine/Discord), HMS-Texte, Slicen, CadQuery, :6000-Client, Profil-Zusammenführung | – | neu |

## 3. Ziele, Nicht-Ziele, Anti-Ziele

**Ziele:** siehe Etappen. **Nicht-Ziele:** Bambu-Cloud/Handy-Anbindung; Firmware-Eingriffe; andere Druckermarken
(Aufbau aber nicht H3C-verdrahtet: Modell/SN/IP sind Konfiguration); eigener Slicer; Textur-/Farb-Backen per nvdiffrast.
**Anti-Ziele (wäre ein Fehlschlag, auch wenn es technisch läuft):**
- Ein Agent startet einen Druck oder ändert Temperaturen **ohne Tills Bestätigung**.
- Der Access Code steht im Klartext in Logs, Memory, Git oder Tool-Ausgaben.
- Das 3D-Erzeugen blockiert die GPU für Sprache/Ollama/ComfyUI ohne Absprache oder lässt 11 GB dauerhaft belegt.
- Ein „fertiges“ Modell kommt beim Slicen kaputt an (nicht wasserdicht, falsch herum, 2 mm groß).

## 4. Ansätze (erwogen)

| Weg | Kosten | Entscheidung |
|---|---|---|
| **A – eigenes Modul**, direkt MQTT/FTPS/RTSP | mittel, voll lokal, unabhängig | **gewählt (Till)** |
| B – über Home Assistant (`ha-bambulab`, kennt H3C) | wenig Code, aber abhängig von HA (gerade in Ablösung, war am 16.12. nicht erreichbar) | verworfen; ha-bambulab dient als **Referenz** (MIT) |
| C – Bambu-Cloud | nicht lokal | verworfen |

Protokoll-Code: an `pybambu` aus ha-bambulab (MIT) orientieren bzw. Teile mit Herkunftsvermerk übernehmen.
BambuStudio nur als **externes Programm** aufrufen (AGPL), nicht einbinden/verändern.

## 5. Aufbau (Vorschlag Buddy – Umsetzung darf abweichen, wenn begründet)

- **Modul `bild3d`**, Teil `backend/printer/` erweitern (siehe 2a). Neue Dateien klein halten (`printer/tunnel6000.py`,
  `printer/camera.py`, `printer/notify.py`, `slicer/…`, `cad/…`).
- **Drucker-Dienst:** eine dauerhafte MQTT-Verbindung je Drucker (Reconnect, `pushall` beim Start, Delta-Merge der
  Reports), Zustand im Speicher + Verlauf in DB. Kamera-Standbilder per ffmpeg auf Abruf, nie dauerhaft streamen.
- **Werkstatt-Worker** (Ort siehe D5; nicht im Kern-venv): Jobs „CAD ausführen“, „Bild→3D“, „Aufbereiten“,
  „Slicen“. Warteschlange mit genau **einem** GPU-Job gleichzeitig; Modell nach Leerlauf entladen (VRAM freigeben).
- **CAD-Ausführung:** Agent schreibt CadQuery-Code → Ausführung in **bubblewrap** (`--unshare-all`, `--tmpfs /var`, nur venv
  read-only + Ausgabeordner rw, Zeit-/Speicherlimit per `timeout`/`prlimit`), Ergebnis STL + Vorschaubild.
- **Aufbereiten:** Ausrichten (Z-oben), auf Zielmaß skalieren, Standfläche planen, wasserdicht prüfen/reparieren,
  Mindestwandstärke prüfen, Vorschau aus 4 Ansichten.
- **Slicen:** BambuStudio-CLI mit H3C-Profilen (Düse/Prozess/Filament wählbar, Filament aus AMS-Belegung vorschlagen).
- **Auftrag:** `.gcode.3mf` über **TCP :6000** hochladen (chunked, `storage:"emmc"`, Pipeline ohne Zwischen-Antworten, MD5 im letzten Chunk) → Druck starten per MQTT `print.project_file` (Vorlage `PRINT_PROJECT_FILE_TEMPLATE` in ha-bambulab `commands.py`; URL-Schema für emmc-Dateien beim ersten Start klären) – nur nach Bestätigung.
- **Geheimnisse:** Access Code im Credential-/Secret-Store, nie in Ausgaben.
- **Abhängigkeiten im Installer:** apt-Pakete aus Stolperstein 1, BambuStudio-AppImage (Version festnageln, Prüfsumme),
  Worker-venv mit torch cu128 + TRELLIS-Abhängigkeiten nur **optional** (Schalter „3D aus Bild“), Modelle ~4,3 GB
  (TRELLIS 3,1 GB + DINOv2 1,13 GB + u2net 176 MB) lazy laden.

**Reihenfolge-Abhängigkeiten:** Etappe 1 braucht nur Python (`paho-mqtt`) + ffmpeg (vorhanden) und kann sofort
starten. D1 und D5 sind entschieden. P10 hängt nur noch an einem
dem ersten echten Druckstart per MQTT (Upload über :6000 ist bewiesen).

## 6. Etappen und Abnahme

Legende: ✅ geht schon (Spike) · 🟡 teilweise · ❌ fehlt

### Etappe 1 – Überwachen
| # | Till kann … | Prüfung (am echten Drucker) | Stand |
|---|---|---|---|
| P1 | den Drucker anlegen (IP, SN, Access Code) und sieht „verbunden“ | Modulseite zeigt Status grün; Code nicht im Log/DB-Klartext | ❌ |
| P2 | Live-Status sehen: Zustand, %, Restzeit, Schicht, Dateiname, Düse/Bett/Kammer | Werte = Display am Drucker (± Aktualisierung) | ✅ Spike |
| P3 | das Kamerabild abrufen | Standbild im Modul und als Buddy-Antwort | ✅ Spike |
| P4 | die AMS-Belegung sehen: Slot, Material, Farbe, Rest-% | stimmt mit Drucker-Display überein | ✅ Spike |
| P5 | Meldungen bekommen bei: fertig, abgebrochen, Fehler/HMS, Spaghetti-Erkennung | einmal real ausgelöst (Druckende reicht für „fertig“), Ziel: **nur Vitrine-Display** (D6) | ❌ |
| P6 | den Buddy fragen „wie weit ist der Druck?“ / „zeig mir den Drucker“ | Buddy-Tools `drucker_status`, `drucker_bild` antworten mit echten Werten | ❌ |

### Etappe 2 – Steuern (setzt D1 voraus)
| # | Till kann … | Prüfung | Stand |
|---|---|---|---|
| P7 | Licht an/aus, Pause, Fortsetzen, Abbrechen, Geschwindigkeitsstufe | jede Aktion einmal am Drucker sichtbar; Abbrechen nur mit Rückfrage | 🟡 Licht ✅ (Spike) |
| P8 | Agenten-Steuerung nur mit Freigabe `bild3d.printer` (bzw. neue `bild3d.printer_control`) und Bestätigung | Agent ohne Freigabe wird abgelehnt (Test + einmal live) | ❌ |

### Etappe 3 – Slicen und Drucken
| # | Till kann … | Prüfung | Stand |
|---|---|---|---|
| P9 | eine STL/3MF hochladen und mit H3C-Profil slicen lassen (Düse, Qualität, Filament wählbar) | Ergebnis mit Druckzeit + Vorschau-PNG; Zeit plausibel zu BambuStudio am PC | ✅ Spike (CLI) |
| P10 | den Auftrag an den Drucker schicken und nach Bestätigung starten | Druck startet real; erscheint in Etappe-1-Status | ✅ Spike 16.12. 10:31 (`hh_halter2`, RUNNING, Slot 8 weiß) |
| P11 | einen Druck nach Ende als Zeitraffer bekommen (Drucker-Zeitraffer oder eigene Standbilder je Schicht → Video) | Video eines echten Drucks im Modul | ❌ |

### Etappe 4 – Erzeugen
| # | Till kann … | Prüfung | Stand |
|---|---|---|---|
| P12 | ein **Funktionsteil** beschreiben („Halter für Fernbedienung, 50×20 mm, 2 Schraublöcher“) → Agent erzeugt CadQuery → STL + Vorschau | Maße im STL = Vorgabe (±0,2 mm), druckt sauber | ✅ Spike |
| P13 | aus einem **Bild** (Upload oder Atelier) eine **Figur** machen | TRELLIS-Lauf < 60 s ohne Laden, Mesh wasserdicht, aufrecht, auf Zielhöhe | ✅ Spike (Qualität begrenzt) |
| P14 | das Modell vor dem Slicen prüfen: 4-Ansichten-Vorschau, Warnung bei zu dünnen Teilen | Vorschau im Modul; dünne Kiemen des Axolotl-Tests werden gemeldet | ❌ |
| P15 | den ganzen Weg in einem Rutsch: Bild/Beschreibung → Modell → slicen → Bestätigung → Druck | ein echter Druck aus HydraHive, von Idee bis Teil | ❌ |
| P16 | GPU wird nach dem Job wieder frei; Sprache/Ollama laufen währenddessen weiter oder warten sauber | `nvidia-smi` vor/während/nach; kein OOM in STT/Ollama | ❌ |

### Etappe 5 – später (nicht Teil der ersten Freigabe)
- Mehrfarbig: Farben aus Bild/Modell den AMS-Slots zuordnen (3MF-Farbbemalung).
- Anbindung an Idee **c40e3d73 „Sehen“** (eigene Fehlererkennung auf dem Kamerabild).
- Filament-Lager mit Verbrauchsverlauf.

## 7. Entscheidungen

| # | Frage | Wer | Stand |
|---|---|---|---|
| D1 | Developer-LAN-Modus | Till | **an** (16.12.) |
| D2 | Druck **starten** nur durch Tills Klick/„ja“, Agenten bereiten nur vor | Vorschlag Buddy | offen |
| D3 | ~~eigenes Modul „Druckwerkstatt“~~ → **Ausbau von `bild3d`** (Bestand gefunden 16.12. 10:40) | Buddy | entschieden |
| D4 | TRELLIS-Teil optional (eigener Schalter, ~15 GB Platte für venv + Modelle) | Vorschlag Buddy | offen |
| D5 | **Wo läuft die Werkstatt?** (a) Worker-Prozess mit eigenem venv auf dem Host, GPU direkt; CAD-Code in Sandbox (bubblewrap/nsjail) – oder (b) eigener Incus-Container mit durchgereichter GPU (Muster `zerlegewerkstatt`), Slicer + TRELLIS + CadQuery darin, Host bleibt sauber. **Vorschlag Buddy: (b)** – Agenten-Code (CadQuery) und 15 GB GPU-Stack gehören nicht auf den Host; apt-Pakete für BambuStudio auch nicht. Kostet: GPU-Passthrough einrichten (Admin), Container-Start ~Sekunden | Till | **ohne Incus → Host** (16.12.): Worker-Prozess mit eigenem venv unter dem Moduldatenordner, CAD in bwrap; BambuStudio-apt-Pakete (Stolperstein 1) über den Installer |
| D6 | Meldungen: **erst mal nur Vitrine-Display** (kein Discord, keine Mail) | Till | **entschieden** (16.12. 10:56) |

## 8. Lizenzen (geprüft über GitHub-API/LICENSE-Dateien, 16.12.2026)

| Teil | Lizenz | Nutzung |
|---|---|---|
| greghesp/ha-bambulab (pybambu) | MIT | Referenz/Übernahme mit Herkunftsvermerk |
| BambuStudio | AGPL-3.0 | nur als externes Programm |
| microsoft/TRELLIS | MIT | Worker |
| facebookresearch/dinov2 | Apache-2.0 | von TRELLIS geladen |
| danielgatis/rembg | MIT | Freistellen (u2net-Gewichte: Lizenz nicht geprüft) |
| spconv | Apache-2.0 | Worker |
| xformers | GitHub meldet NOASSERTION – **nicht geprüft** | Worker; vor Release prüfen |
| CadQuery | Apache-2.0 | CAD-Sandbox |
| nvdiffrast | NVIDIA, nur nicht-kommerziell | **nicht verwenden** |
| ClusterM/open-bamboo-networking | AGPL-3.0 | nur **Protokollbeschreibung** (research/06.04, 08.14, 09.06) gelesen; Code selbst geschrieben, nichts übernommen |
| Hunyuan3D 2.x | schließt EU aus | **nicht verwenden** |

## 9. Lehren vom 16.12. (Druck-Tag) – verbindlich für alle Aufträge

Referenz-Werkzeug (funktioniert am echten Drucker, ist die Vorlage für das Modul): `_work/bambu/h3c/h3c.py`
und `_work/bambu/h3c/ANLEITUNG.md` (Workspace des Projekts Hydrahive DEV). Daten: `_work/bambu/report.json` (pushall-Mitschnitt).

| # | Erkenntnis | Beleg |
|---|---|---|
| L1 | **Hotend-Typen:** `print.device.nozzle.info[]`: 9 Einträge, id 16..23 + id 0 (= gerade am Kopf). Typcode 2. Zeichen: `S`=Standard, `H`/`E`=High Flow, `U`=TPU High Flow; Tills H3C: 8× `HS01`, 1× `HT01` (TPU, Platz 8). **Display-Düse = `addr_id`+1.** `snow = 0x2000+Slot` → gespeist aus AMS-Slot, `0xFExx`/`0xFFxx` = leer | ha-bambulab (MIT) `models.py`; Messung |
| L2 | Slice muss `extruder_nozzle_volume_type` = eingebaute Hotends haben (Tills: `Standard×7, TPU285, Standard`), sonst Abbruch `0500_80D0` | Druck 1 Hydra |
| L3 | **Düsenwahl macht NICHT die Firmware:** `<filament group_id=N>` in `slice_info.config` = Werkzeug `TN` = Display-Düse N+1. Die BambuStudio-CLI 02.09.02.65 liest die Zuordnung aus **`Metadata/model_settings.config` `<plate>` `filament_map_mode`** – steht dort `Auto For Flush`, verteilt sie selbst 0..n (→ Druck mit leeren Düsen). Richtig: dort UND in `project_settings` `Nozzle Manual` + `filament_nozzle_map` (0-basierter Platz je Filament, Mischfilament = Platz der 1. Komponente) + `filament_volume_maps` | Druck 2 Hydra (leere Düsen 2/4), Farbtest danach korrekt; BambuStudio `MultiNozzleUtils.cpp` |
| L4 | **Vor-Druck-Prüfung Pflicht:** je Filament Düse (`group_id`+1) muss genau diese Farbe geladen haben (Farbabstand), Hotend-Typen passen, `printer_model_id`=N10, G-Code-MD5 stimmt. Start nur wenn grün | `h3c.py check` |
| L5 | `ams_mapping` = 28 + Slot je echtem Filament (AMS 3H `ams_id` 32), `ams_mapping2` = `[{ams_id:32, slot_id}]`; Mischfarben bekommen keinen Eintrag. Tills Belegung: Düse 1 blau (Slot 0), 3 pink (2), 5 gelb (4), 7 schwarz (6), 9 weiß (8) | Bambuddy `tray_ids.py` (nur gelesen, AGPL) bestätigt 28+Slot |
| L6 | Mischfarben: bis 2–3 Komponenten, max 64 Mischfarben/Druck (`MAX_MIXED_FILAMENT_COUNT`), Sublayer (`enable_mixed_color_sublayer`), Z-Verlauf (`filament_mixed_gradient`, Bereich 0.1–0.9). **Gemessene Mischfarben** liegen dem Slicer bei: `resources/filament_mixing/standard_color_recipes.json` (Modus CMYKW = exakt Bambu PLA Palette C/M/Y/K/W = Tills Spulen). Farbmodell `FilamentMixerModel.hpp` ist **MIT** (übernehmbar) | Farbstreifen-Druck 16.12. (66 Kacheln + 3 Verläufe, sauber); Till: Mischen läuft über Nacht zuverlässig |
| L7 | Phasen-Texte `stg_cur`: Liste aus pybambu `CURRENT_STAGE_IDS` (MIT), z. B. 39 = Düsen-Versatz kalibrieren (bei Mehrfarb-Drucken ~5–15 min) | `h3c/stages.json` |
| L8 | Kamera: Standbild via ffconcat über stdin (URL nie als Argument) | `bild3d/backend/printer/camera.py` (schon gemergt) |
| L9 | Bild→3D-Figuren (Hunyuan/TRELLIS) sind als Form zu grob für schöne Figuren; Bemalung nach Regeln wirkt wie Farbkleckse (Hydra v2 von Till verworfen). Figuren-Pfad nur mit klarer Qualitätswarnung | Till 16.12. 20:17 |

## 10. Etappen „Modul komplett“ (Punkte DA1…DF23, je Auftrag eine Etappe; Präfix = Etappe, damit keine Verwechslung mit den Entscheidungen D1–D6 in §7)

Legende wie §6. Jede Etappe = eigener PR auf `hydrahive2-modules`, CI grün, **Beleg am echten Drucker**.
Druckstart/stop/pause durch Agenten **nur nach Tills ausdrücklichem Ja** im Chat (DA2 gilt).

### D-Etappe A – Sicher drucken (Stufe 1)
| # | Till kann … | Prüfung |
|---|---|---|
| DA1 | eine fertige `.gcode.3mf` über das Modul an den Drucker schicken – Upload über **TCP :6000** (emmc), kein FTPS mehr nötig | Upload einer echten Datei, `result 0`, Datei erscheint in der Dateiliste des Druckers |
| DA2 | vor dem Start sieht er die **Vor-Druck-Prüfung** (L4) mit klarer Liste „Farbe → Düse → geladen?“; rot = Start gesperrt | Test mit Tills Fehlerdatei (Düse 2/4 leer → rot) und der korrigierten (grün) – beide liegen in `_work/bambu/slicer/outMC4` bzw. `outMC5` |
| DA3 | den Druck **starten** (`brtc://emmc/…`, `ams_mapping` automatisch aus Belegung, L5) – nur nach Bestätigung | ein echter kurzer Druck (Farbtest-Datei `_work/bambu/slicer/outFT/farbtest_n10.gcode.3mf`, 23 min) startet und läuft, nach Tills Ja |
| DA4 | Pause/Weiter/Stop/Licht/Geschwindigkeit aus dem Modul | jede Aktion einmal am Gerät, Stop mit Rückfrage |
| DA5 | **Hotend-Regal** (9 Plätze: Typ, Flow, geladene Farbe, Quelle, Verschleiß) und **Phase** deutsch im Status | Werte = Display |

### D-Etappe B – Eigene Drucker-Seite (Till: „mit eigener Seite“)
| # | Till kann … | Prüfung |
|---|---|---|
| DB6 | eine eigene Seite „Drucker“ im Modul öffnen: Live-Status, **Live-Kamera** (Standbild-Folge reicht, z. B. alle 2 s, nur solange die Seite offen ist), AMS 3H mit 9 Slots + Hotend-Regal wie am Gerät angeordnet, Fortschritt/Restzeit/Schicht/Phase, Fehler deutsch | Screenshot der Seite während eines echten Drucks |
| DB7 | auf der Seite: Datei wählen → Prüfung → Start (mit Bestätigungsdialog), Steuerknöpfe | Bedienung einmal live |
| DB8 | Druckverlauf (Archiv): Name, Dauer, Ergebnis, Gramm je Farbe, Endbild der Kamera | 2 echte Drucke im Verlauf |

### D-Etappe C – Auto-Slicen (Stufe 2)
| # | Till kann … | Prüfung |
|---|---|---|
| DC9 | STL/3MF/STEP hochladen → automatisch ausrichten/anordnen → slicen mit H3C-Profil; Qualität, Material (PLA/PETG/TPU/… „alle die gehen“), Stützen, Füllung wählbar | Halter-STL wird gesliced, Zeit/Gramm/Vorschau-PNG plausibel |
| DC10 | Hotend-Typen und Düsen-Zuordnung kommen **automatisch aus dem Live-Drucker** (L1–L3); Material nur auf passende Hotends (TPU → HT01) | Slice + Prüfung (DA2) grün ohne Handarbeit |
| DC11 | gespeicherte **Rezepte** (Profil+Material+Platte) → „mit Rezept X drucken“ | ein Rezept anlegen und nutzen |

### D-Etappe D – Farben (Stufe 3)
| # | Till kann … | Prüfung |
|---|---|---|
| DD12 | bemalte 3MF / Modellfarben werden automatisch auf geladene Spulen gemappt; fehlende Farben → Vorschlag Mischung aus **gemessener** Tabelle (L6) oder Hinweis „lade Farbe X in Düse Y“ | eine bunte 3MF mit 1 fehlenden Farbe |
| DD13 | Mischfarben-Editor (Komponenten, Verhältnis, Verlauf) mit Vorschaufarbe aus dem MIT-Farbmodell/der Messtabelle | eine Mischung anlegen, slicen, drucken |
| DD14 | Farbtest-Streifen per Knopf (alle geladenen Spulen + Mischungen) | wie Druck 16.12. |

### D-Etappe E – Leitstand (Stufe 4)
DE15 Warteschlange mit „Platte leer?“-Bestätigung · DE16 AMS-3H-Trocknen · DE17 Spulenlager (Rest aus `remain_g`, Verbrauch aus `used_g`) · DE18 Zeitraffer (P11) · DE19 Temperaturen/Lüfter/Kammerheizung.

### D-Etappe F – KI (Stufe 5)
DF20 Agent-Werkzeuge für alles oben (Start immer mit Bestätigung) · DF21 CadQuery-Funktionsteile (P12) · DF22 Fehlererkennung auf dem Kamerabild (Spaghetti, „druckt ohne Filament“) → Pause + Vitrine · DF23 Platte-leer-Erkennung vor dem Start.
