# Zieldokument: Modul „Bild-zu-3D“ (`bild3d`)

> **Status:** ENTWURF (Buddy, 30.11.2026). Till: „fangen an das Modul so weit zu bauen, wie es geht“ und „nur lokale Lösungen,
> keine Provider“. Gebaut wird zuerst, was ohne GPU prüfbar ist (E1); E2 braucht den GPU-Rechner.
> **Repo:** `hydrahive2-modules/bild3d/`. **Auslöser:** Projekt-Agent „SHIP IT ADVENTURE EVENT“ (Diorama, Abgabe Mi 02.12. 23:59)
> braucht ein Bild-zu-3D-Werkzeug. Task `aa3f0dfb`.

## 1. Absicht und Warum
Agenten sollen aus einem Bild ein 3D-Modell (`.glb`) im eigenen Workspace erzeugen, das sich ohne Nacharbeit in eine
three.js-Szene stellen lässt. Heute gibt es lokal nur Bild und Video (Local Media Runtime, ComfyUI). 3D fehlt.

## 2. Ziele, Nicht-Ziele, Anti-Ziele
**Ziele**
- Werkzeug `image_to_3d` (Bildpfad, optional Prompt und weitere Ansichten) → Auftrag; `image_to_3d_status` → Stand und Ergebnis.
- Ergebnis: `.glb` mit eingebetteter Textur (PBR, wenn das Modell sie liefert), Y-Achse oben, Ursprung unten in der Mitte,
  einheitlicher Maßstab, vorgebbare Dreieckszahl (10 bis 30 Tausend), klein genug für eine Webseite.
- three.js lokal als Dateien für Agenten (kein Download nötig).
- Ein Rückfall ohne GPU: klarer Fehler, nie ein Anbieter.

**Nicht-Ziele (diese Etappen):** Auto-Rigging, Sound-Effekt-Modell, GPU für die Agenten-Shell, Text-zu-3D ohne Bild,
Hintergrund entfernen (macht der Agent mit `generate_image(transparent)`).

**Anti-Ziele (wäre ein Fehlschlag, obwohl es läuft)**
- Ein Bild oder Prompt verlässt das eigene Netz (Cloud-Fallback, Anbieter-API).
- Das Werkzeug liest oder schreibt außerhalb des Workspace des Aufrufers (Pfad-Tricks, Symlinks).
- Ein Auftrag blockiert die Shell (Limit 600 s) oder geht bei einem Neustart verloren.
- Das Ergebnis sieht nur im Testbild gut aus (falsch ausgerichtet, schwebt über dem Boden, riesige Datei).
- Ein Modell wird ungefragt geladen (Größe, Lizenz).

## 3. Vorgaben aus dem Bestand (am Code belegt, 30.11.2026)
- **Local Media Runtime** (`docs/specs/local-media-runtime.md`, freigegeben): ComfyUI nur auf localhost eines GPU-Rechners,
  Opt-in im System-Fenster, Sperre unter 12 GB VRAM, kein Cloud-Fallback, Modelle nur nach Größen- und Lizenzbestätigung.
  Gebaut sind Bild und Video (`llm/video_backends/_comfyui.py`, `_runner.py`, vier Abläufe). **3D fehlt.**
- **Module** laden Werkzeuge über `ctx.register_tool`, Migrationen über `ctx.register_migrations`, Hintergrundarbeit über
  `ctx.register_job` (periodisch, vom Rahmen überwacht). Ein Werkzeug bekommt `ToolContext` mit `workspace` und `user_id`.
- **Pilot-Rechner:** Workstation mit RTX 5060 Ti (16 GB). Der Hauptserver `.4` hat nur eine 5-GB-Karte, die der Agenten-Shell
  verborgen ist; dort läuft 3D nicht. Ob die Runtime auf der Workstation oder auf `.2` heute läuft, ist **nicht bestätigt**.
- three.js 0.184.0 liegt unter `frontend/node_modules/three`. **Wichtig:** `three.module.js` lädt `three.core.js` nach,
  beides muss mit (steht nicht in der Wunschliste des Agenten); die Beispiele importieren `"three"` und brauchen eine importmap.
- `gltfpack` (Meshopt, vereinfachen, Texturen) ließ sich per npm holen. Kein `numpy`, `trimesh` oder `torch` im Server-venv.

## 4. Ansatz (Entscheidung, zur Prüfung)
**Weg A (gewählt): Auftrag im Modul, Berechnung per ComfyUI auf dem GPU-Rechner, Nachbearbeitung auf dem Server in
reinem Python plus `gltfpack`.** Verworfen: Anbieter-API (Till: nur lokal); eigener Python-Dienst mit `torch` auf dem
Server (keine GPU dort); Nachbearbeitung mit `trimesh` (nicht installiert, nur für Zahlen nötig, die sich aus dem GLB lesen lassen).

### 4.1 Auftrag und Zustand
- `image_to_3d` legt einen Auftrag an und kehrt **sofort** zurück (Auftrags-ID). Zustände: `queued` → `running` → `post` →
  `done` | `failed` | `cancelled`. Eigene Tabelle (Migration), an Nutzer und Workspace gebunden.
- Ein periodischer Modul-Job (`ctx.register_job`) treibt die Aufträge voran; ein Neustart verliert nichts (Zustand in der DB).
- Parallelität: ein laufender Auftrag je Backend, weitere warten. Abbruch und Zeitlimit (Standard 30 min) sind Pflicht.
- Verhalten ohne Backend: Fehler `bild3d_no_backend` mit Satz, was zu tun ist; **kein** Cloud-Weg.

### 4.2 Eingaben
- `image` (Pfad im Workspace), `prompt` (optional), `views` (optional: Pfade für hinten, links, rechts), `max_triangles`
  (Standard 20000, Bereich 1000 bis 100000), `height_m` (Standard 1.0), `quality` (`fast`|`good`).
- Bild: PNG/JPEG/WebP, höchstens 20 MB und 8192 px je Seite, Pfad wird aufgelöst und muss unter dem Workspace liegen;
  Symlinks nicht folgen.

### 4.3 Nachbearbeitung (auf dem Server)
1. GLB prüfen (Kopf, JSON- und BIN-Teil, eingebettete Bilder, Größenlimit).
2. Dreiecke aus den Zugriffen zählen; über dem Ziel: mit `gltfpack` vereinfachen (Anteil aus Zahl und Ziel).
3. **Ausrichten:** Y oben, Mittelpunkt in X/Z, Unterkante auf Y=0, einheitlicher Maßstab auf `height_m` – als Transform am
   Wurzelknoten, Geometrie unverändert. Die Achsenlage der Rohausgabe wird **gemessen** (E2), nicht angenommen.
4. **Verkleinern:** Meshopt-Kompression, Texturen als WebP (KTX2 nur wenn `basisu` vorhanden).
5. Ergebnis als `<workspace>/models/<name>.glb` plus kleine `<name>.json` (Dreiecke, Maße, Quelle, Dauer).

### 4.4 Werkzeuge für Agenten
`image_to_3d`, `image_to_3d_status` (auch Liste und Abbruch), `web3d_vendor` (kopiert die benötigten three.js-Dateien samt
`three.core.js`, Draco-Decoder und Meshopt-Decoder nach `<workspace>/<ziel>/vendor/three/` und schreibt eine importmap-Vorlage).
Sichtbar für den Buddy und für Projekt-Agenten (ein Schalter, keine Werkzeug-Liste); nie für Spezialisten.

### 4.5 Backend (E2)
ComfyUI-Ablauf für TRELLIS.2 (später Hunyuan3D 2.1 als Alternative) in `workflows/`, Platzhalter für Bild und Seed,
Ausgabeknoten `SaveGLB`. Zugriff über die gekoppelte Runtime (`api_base` aus der Konfiguration, nie aus dem Auftrag).
**Zu messen auf der Karte:** VRAM-Bedarf, Dauer je Modell, ob der Ablauf mit der installierten ComfyUI-Version läuft, wie ComfyUI
eine GLB im Verlauf meldet, Achsenlage der Ausgabe. Bis dahin gelten die Zahlen aus der Websuche als unbestätigt
(TRELLIS.2: genannt „mindestens 12 GB“ und „Ampere oder neuer“ – nicht geprüft).

## 5. Was entschieden ist / Was offen ist
**Entschieden (Till):** nur lokal, kein Anbieter; Modul im Hub-Repo; heute so weit bauen wie möglich.
**Offen (ändert den Plan):**
- Läuft die Local Media Runtime auf der Workstation (`.197`) oder `.2`? (Till kann auf `.2` installieren; Zugang zur
  Workstation fehlt gerade – Passwort vergessen.) → bestimmt, wo E2 geprüft wird.
- Reicht TRELLIS.2 allein, oder soll Hunyuan3D 2.1 von Anfang an dabei sein? (Empfehlung: erst TRELLIS.2.)
- Soll ein Modell nach der Messung auf der Karte als „Standard“ im Cockpit auswählbar sein?

## 6. Etappen
1. **E1 (ohne GPU, heute):** Auftrag und Zustand, Werkzeuge, Nachbearbeitung samt `gltfpack`, `web3d_vendor`, ein **Fake-Backend**
   für Tests, Hilfe-Artikel.
2. **E2 (braucht GPU-Rechner):** ComfyUI-Backend und TRELLIS.2-Ablauf, Messungen, echter Lauf bis zur `.glb` im Viewer.
3. **E3:** mehrere Ansichten, Hunyuan3D-Alternative, Vorschau und Auftragsliste in der Oberfläche.

## 7. Abnahme-Punkte
**E1**
- **P1** `image_to_3d` antwortet sofort mit Auftrags-ID; `image_to_3d_status` zeigt die Zustände; ein Auftrag überlebt einen
  Neustart (Test mit Gegenprobe).
- **P2** Pfad außerhalb des Workspace, `..` und Symlink werden abgelehnt (Tests je Fall); zu großes oder falsches Bild ebenso.
- **P3** Nachbearbeitung: Testmodell landet mit Unterkante bei Y=0, Mitte bei X/Z=0, Höhe = `height_m` (Messung am Ergebnis).
- **P4** Dreieckszahl nach der Nachbearbeitung ≤ Ziel (Toleranz 5 %); Textur bleibt eingebettet; PBR-Material bleibt erhalten.
- **P5** Ergebnis ist ein gültiges GLB (Kopf, Chunks), kleiner als die Rohdatei, und lädt in three.js (Playwright-Test).
- **P6** Ohne Backend: Fehler `bild3d_no_backend`, kein Netzaufruf nach außen (Test).
- **P7** `web3d_vendor` kopiert genau die Dateien der Liste inklusive `three.core.js`; Prüfsummen gleich der Quelle.
- **P8** Auftrag über 600 s blockiert nichts; Abbruch und Zeitlimit wirken.
- **P9** Hilfe-Artikel nach `ziele/hilfe-aktuell.md`.

**E2**
- **P10** Ein echtes Bild wird auf dem GPU-Rechner zu einer `.glb`, im Viewer angesehen (Screenshot), mit gemessener Dauer und
  gemessenem VRAM im Bericht.
- **P11** Das Modell lädt nur nach Bestätigung von Größe und Lizenz; ein Ausfall des Rechners ist ein verständlicher Fehler.

**Querschnitt**
- **P12** Reviewer und Sicherheits-Reviewer je Etappe (Pfade, Datei-Verarbeitung, Netz).
