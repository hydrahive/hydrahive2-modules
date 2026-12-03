# Zieldokument: Modul „Bild-zu-3D“ (`bild3d`)

> **Status:** FREIGEGEBEN, E1 bis E3 gebaut (Stand 03.12.2026). Freigabe: Till, 30.11.2026, „ok los“, nachgeführt nach der Probe auf `.2`. Anzeigename **„3D-Werkstatt“**. Till: „fangen an das Modul so weit zu bauen,
> wie es geht“, „nur lokale Lösungen, keine Provider“. Gebaut wird zuerst, was ohne GPU prüfbar ist (E1); E2 braucht den GPU-Rechner.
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
- Oberfläche für Menschen: Bild wählen, „In 3D umwandeln“, Fortschritt, Modell zum Drehen ansehen, Galerie, Herunterladen.
- Grundlage für 3D-Druck (Till 30.11.: Bambu-Lab-Drucker kommt nächste Woche) – eigene Etappe E4, siehe 6.
- three.js lokal als Dateien für Agenten (kein Download nötig).
- Ein Rückfall ohne GPU: klarer Fehler, nie ein Anbieter.

**Nicht-Ziele (diese Etappen):** Druck-Export und Druckeranbindung vor E4, Auto-Rigging, Sound-Effekt-Modell, GPU für die Agenten-Shell, Text-zu-3D ohne Bild,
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
- **GPU-Rechner (gemessen 30.11., nur gelesen):** `.2` (hydrahive-master) und `.197` (tills-master-wks) haben beide eine **RTX 5060 Ti
  (16,3 GB, je etwa 13 GiB frei)**, die Runtime ist installiert (ComfyUI 0.21.1, torch 2.11+cu128, Container `hydra-comfyui`, nur
  localhost). `.2` hat 1,3 TB frei, `.197` 209 GB. Der Hauptserver `.4` hat nur eine 5-GB-Karte, die der Agenten-Shell verborgen
  ist; dort läuft 3D nicht. **Zugang des Buddys:** `.2` über `hhadmin` (Gruppe docker), `.197` über `hydra` (kein Zugriff auf
  `/var/lib/hydrahive2/local-media/models`, daher eigener Arbeitsordner).
- **Vorhandene 3D-Knoten in ComfyUI 0.21.1 (gemessen auf beiden Rechnern):** `EmptyLatentHunyuan3Dv2`, `Hunyuan3Dv2Conditioning`,
  `Hunyuan3Dv2ConditioningMultiView`, `VAEDecodeHunyuan3D`, `VoxelToMesh`, `VoxelToMeshBasic`, `SaveGLB`. Sie erzeugen nur die
  **Form**; ein lokaler Textur-Knoten fehlt (nur Anbieter-Knoten, nicht erlaubt). **Es liegt auf keinem Rechner ein 3D-Modell**
  (nur SDXL, Flux-2-klein, Wan 2.1) und nur der ComfyUI-Manager als Custom-Knoten.
- **Modell-Lizenzen (am Hugging-Face-Eintrag gelesen, keine Rechtsberatung):** TRELLIS.2-4B: MIT, etwa 15,1 GiB, Form
  und Textur, **braucht aber DINOv3 (`gated: manual`, Konto nötig) → gestrichen (Till: keine Konten)**. Step1X-3D: Apache-2.0. **Hunyuan3D 2.0 (4,6 GiB je Modell):** Tencent-Lizenz **„nicht in EU, UK, Südkorea“** (auch
  für Ausgaben, Abschnitt 5c), Ausgabe darf kein anderes KI-Modell verbessern (5b). Stable Fast 3D: gesperrt (Zustimmung nötig).
  Der Server steht in der EU: Hunyuan nur als Rückfall und nur mit ausdrücklicher Freigabe (Till hat die Klausel gelesen,
  30.11., „beides ja“).
- **three.js:** auf `main` keine direkte Abhängigkeit mehr (nur über `react-force-graph-3d`), das Lockfile pinnt 0.184.0 mit Prüfsumme.
  `three.module.js` lädt `three.core.js` nach (muss mit); die Beispiele importieren `"three"` und brauchen eine importmap.
- **Pfad-Helfer:** `safe_path` im Kern folgt Symlinks (prüft nur das Ziel). Das Modul braucht eine **eigene** Prüfung (Pfad auflösen,
  gegen den Workspace vergleichen, Symlinks ablehnen). *(Aussage der Bauherren-Prüfung, noch nicht selbst gegen den Helfer geprobt.)*
- **Rahmen-Grenzen (Bauherren-Prüfung):** `default_agent_tools` gilt nur für Master; ein Projekt-Agent kann Werkzeuge über
  `configure_specialist` an Spezialisten weitergeben; eine harte Sperre „nie Spezialisten“ gibt es nicht. Der Kern kennt nur die
  Kategorien `image` und `video` (`_base.py`), `fetch_output` macht aus allem außer Bildern MP4, `run_local_media` hat 300 s
  Zeitlimit, der Media-Worker-Vertrag der Spec ist nicht gebaut. Jobs (`register_job`) sind asyncio-Tasks in einem Prozess.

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
Sichtbarkeit (Entscheidung Till 30.11.: „Spezialisten können auch“): weiche Variante – Bereich über `agent_areas` mit einem Schalter im
Agenten-Editor, Standard **aus**, `default_agent_tools` für den Buddy; Spezialisten und Projekt-Agenten dürfen es, wenn der Besitzer es
einschaltet. Eine harte Sperre nach Agententyp gibt es nicht und ist nicht Teil dieses Auftrags. Wer es nutzen darf (Capability):
**nur Admins** (`admin_only`), weil die GPU geteilt und knapp ist; Till kann es später öffnen.

### 4.5 Backend (E2) – gemessen 30.11. auf `.2`
**Modell (Entscheidung Till 30.11.): Hunyuan3D 2.1**, Datei `hunyuan_3d_v2.1.safetensors` aus `Comfy-Org/hunyuan3D_2.1_repackaged`
(7 365 943 290 Byte, sha256 `5f21e98a6cb99b13b5e224abaee33929570fff7af2b6a0060001559a04ba9d72`, ungesperrt, Tencent-Lizenz
„nicht in EU/UK/Südkorea“ – von Till gelesen und freigegeben). Nur **eingebaute** ComfyUI-Knoten, kein Fremdcode.
**Ablauf (läuft):** `ImageOnlyCheckpointLoader` → `ModelSamplingAuraFlow` (shift 1) → `CLIPVisionEncode` (center) →
`Hunyuan3Dv2Conditioning` → `EmptyLatentHunyuan3Dv2` (4096) → `KSampler` (30 Schritte, cfg 5, euler/normal) →
`VAEDecodeHunyuan3D` (8000, 256) → `VoxelToMesh` (surface net, 0.6) → `SaveGLB`.
**Messung (Probe-Container `probe3d`, Port 8189, Testbild aus der ComfyUI-Vorlage):** 55 s, VRAM-Spitze 10,5 GiB gesamt,
GLB 7,3 MB, **410 598 Dreiecke, nur `POSITION`** (keine Normalen, kein UV, kein Material), Box etwa 1,5 × 2,0 × 1,0, Mitte im
Ursprung. Form geschlossen und sauber. Folgerung: Normalen, Vereinfachung, Ausrichtung und **Farbe** macht das Modul selbst
(Projektion des Eingabebilds von vorn; Rückseite nur angenähert – das steht im Hilfe-Artikel).
Das Modell bleibt in `/home/hhadmin/3d-probe/` liegen (Till 30.11.). `hydra-comfyui` wurde nicht angefasst.
**Backend-Schnittstelle (Entscheidung Buddy):** eigener dünner ComfyUI-Client im Modul, liest nur `api_base` aus der
Runtime-Konfiguration (nie aus dem Auftrag). Ablauf als Datei in `workflows/`, Platzhalter für Bild und Seed.
**Wege zum Backend (Entscheidung Till 30.11.: „auf der .2 und auf der .4, flexibel, Verbindung über Föderation“):**
- **Lokal:** Läuft das Modul auf dem GPU-Rechner (`.2`), spricht es direkt mit dem eigenen ComfyUI (`127.0.0.1`).
- **Föderation:** Läuft es auf einem Server ohne GPU (`.4`), schickt es den Auftrag über die Server-Kopplung an einen gekoppelten
  Partner mit GPU, der Partner rechnet mit seinem eigenen Modul, das Ergebnis kommt zurück. Das Modul wählt den Weg selbst.
- **Gemessen (Code `main` 4dabf72a, DB der `.4`):** Die Kopplung überträgt heute nur Text (`MAX_TEXT = 200 000`), keine Dateien;
  die `.4` ist nur mit dem Hub gekoppelt, nicht direkt mit der `.2`. Daher braucht der Föderations-Weg eine **allgemeine
  Kern-Erweiterung „Dateien für Module über die Föderation“** (signiert, Größenlimit, eigenes Zieldokument) und eine direkte
  Kopplung `.4` ↔ `.2` (macht Till).
- Die Backend-Schnittstelle im Modul ist von Anfang an austauschbar (lokal / Föderation / Fake für Tests).

### 4.6 Abhängigkeiten im Modul (Entscheidung Buddy)
- `gltfpack` wird **mitgeliefert** (npm-Paket, JS und WASM, MIT; Aufruf mit `node`). Fehlt `node`, ist das ein klarer Fehler
  `bild3d_node_missing`, kein stiller Verzicht auf die Verkleinerung.
- three.js wird als **feste Kopie** im Modul mitgeliefert (`vendor/three/`, 0.184.0, mit Prüfsummen, inklusive `three.core.js`,
  Draco- und Meshopt-Decoder); `web3d_vendor` kopiert aus dieser Kopie, nicht aus `node_modules` des Kerns.
- Modell-Lizenz wird **vor jedem Laden** angezeigt (Name, Gebiet, Größe); ohne Bestätigung wird nichts geladen.
- Sperre: **ein laufender 3D-Auftrag** (nur im Modul). Bild- und Videojobs auf derselben Karte sind dadurch **nicht** abgestimmt
  und können den Lauf verdrängen; das steht im Hilfe-Artikel.

## 5. Was entschieden ist / Was offen ist
**Entschieden (Till, 30.11.):** nur lokal, kein Anbieter; Modul im Hub-Repo; heute so weit bauen wie möglich; Spezialisten dürfen das
Werkzeug (weiche Variante); Modell auf den GPU-Rechnern laden ist freigegeben; TRELLIS.2 in einem getrennten Container probieren ist
erlaubt; Hunyuan3D trotz EU-Klausel freigegeben. TRELLIS.2 gestrichen (Konto nötig). Modell darf auf `.2` liegen bleiben.
**Entschieden (Buddy, am Code belegt):** eigener ComfyUI-Client im Modul (kein Kern-PR vorab), `gltfpack` und three.js mitgeliefert,
Sperre nur im Modul, `admin_only` als Standard, Pfadprüfung im Modul selbst, Tests mit Node/Chromium laufen lokal und werden in der CI
übersprungen, wenn Node oder Chromium fehlt (P4 und P5 belegt die CI dann **nicht**; der PR sagt das offen).
**Entschieden (Till, 03.12.):** E2b (Föderations-Weg) **pausiert**. Die Erweiterung des Moduls (Bambu-Druck, Farbe für den
H2C, 3D-Scan, Modellieren, Skelett) bekommt ein **eigenes Zieldokument**; dieses Dokument bleibt die Grundlage für E1 bis E3.
**Offen:**
- Für E4: Anschluss (LAN/Cloud) und Slicer – Drucker (laut Till Bambu Lab H2C) ist noch nicht da; Recherche läuft.
- Zugang `.197`: Modell-Ordner nur für den Dienst lesbar; Probe dort nur mit eigenem Arbeitsordner.

## 6. Etappen
1. **E1 (ohne GPU, heute):** Auftrag und Zustand, Werkzeuge, Nachbearbeitung samt `gltfpack`, `web3d_vendor`, ein **Fake-Backend**
   für Tests, Hilfe-Artikel.
2. **E2 (GPU-Rechner):** ComfyUI-Backend mit dem gemessenen Hunyuan-2.1-Ablauf, Farbe aus dem Eingabebild, echter Lauf bis zur
   `.glb` im Viewer.
2b. **E2b:** Föderations-Weg (nach der Kern-Erweiterung, eigener Task; das Diorama hängt nicht davon ab).
3. **E3:** Oberfläche „3D-Werkstatt“ (Bild wählen, Fortschritt, 3D-Ansicht, Galerie, Herunterladen); später mehrere Ansichten.
4. **E4 (wenn der Drucker da ist):** Druck-Ausgabe – geschlossene Form prüfen, Maße in Millimetern, Export STL/3MF, Anbindung an
   den Bambu-Lab-Drucker. Eigenes Zieldokument, sobald Modell und Anschluss bekannt sind.

## 7. Abnahme-Punkte
**E1**
- **P1** `image_to_3d` antwortet sofort mit Auftrags-ID; `image_to_3d_status` zeigt die Zustände; ein Auftrag überlebt einen
  Neustart (Test mit Gegenprobe).
- **P2** Pfad außerhalb des Workspace, `..`, Symlink auf Datei und auf Ordner werden abgelehnt (Tests je Fall, **eigene** Prüfung im Modul,
  nicht `safe_path`); zu großes oder falsches Bild ebenso.
- **P3** Nachbearbeitung: Testmodell landet mit Unterkante bei Y=0, Mitte bei X/Z=0, Höhe = `height_m` (Messung am Ergebnis).
- **P4** Dreieckszahl nach der Nachbearbeitung ≤ Ziel (Toleranz 5 %); Textur bleibt eingebettet; PBR-Material bleibt erhalten.
  *(Läuft lokal mit `node`; in der CI übersprungen, wenn `node` fehlt – der PR sagt das offen.)*
- **P5** Ergebnis ist ein gültiges GLB (Kopf, Chunks), kleiner als die Rohdatei, und lädt in three.js (Playwright-Test).
- **P6** Ohne Backend: Fehler `bild3d_no_backend`, kein Netzaufruf nach außen (Test). Ohne `node`: Fehler `bild3d_node_missing`.
- **P6a** Sichtbarkeit: Werkzeuge nur mit eingeschaltetem Schalter im Agenten-Editor; Capability `admin_only` (Test mit Gegenprobe: Nicht-Admin
  bekommt Verweigerung).
- **P7** `web3d_vendor` kopiert genau die Dateien der Liste inklusive `three.core.js` aus der **mitgelieferten** Kopie `vendor/three/`;
  Prüfsummen gleich der Liste im Modul; eine Seite mit importmap lädt `GLTFLoader` im Browser ohne Netz (Test).
- **P8** Auftrag über 600 s blockiert nichts; Abbruch und Zeitlimit wirken.
- **P9** Hilfe-Artikel nach `ziele/hilfe-aktuell.md`.

**E2**
- **P10** Ein echtes Bild wird mit dem Ablauf aus 4.5 auf dem GPU-Rechner zu einer **farbigen** `.glb`, im Viewer angesehen (Screenshot), mit gemessener Dauer und
  gemessenem VRAM im Bericht.
- **P11** Das Modell lädt nur nach Bestätigung von Größe und Lizenz; ein Ausfall des Rechners ist ein verständlicher Fehler.

**Querschnitt**
- **P12** Reviewer und Sicherheits-Reviewer je Etappe (Pfade, Datei-Verarbeitung, Netz).

## 8. Stand (03.12.2026, Buddy, belegt)
- **E1, E2a, Farbe:** PR #501 gemergt (`9b2b159`). Aufträge, Werkzeuge `image_to_3d`, `image_to_3d_status`, `web3d_vendor`,
  Pfad- und Bildprüfung, Nachbearbeitung mit gltfpack, three.js 0.184.0 im Modul, lokales ComfyUI-Backend (`workflows/hunyuan21.json`),
  Farbe als Projektion von vorn, Rückseite in ruhiger Grundfarbe. Hilfe-Artikel vorhanden.
- **E3:** PR #502 gemergt (`0acbe34`), Version 0.2.0. Seite „3D-Werkstatt“ mit Auftragsliste, 3D-Ansicht, Herunterladen und Abbruch.
  **Lücke:** Auf der Seite kann man noch keinen Auftrag starten; das geht nur über einen Agenten.
- **Kern #857** gemergt: Modell-Katalog, Hunyuan3D 2.1 wird nach Bestätigung von Größe und Lizenz geladen. Befund F1 hat einen eigenen Task.
- **Live auf `.2`:** Modell geladen. Echter Lauf mit dem Modul-Code gegen `hydra-comfyui` (61 s, 406 480 → 19 946 Dreiecke,
  252 KB, mit Textur). **Abnahme durch Till am 03.12.:** Modul installiert, Menüpunkt und Werkzeug ok (P10).
- **Farbe, ehrlich:** vorne gut; an den Seiten harte Kante; hinten eine ruhige Fläche. Für einen Blick von vorn brauchbar.
- **Offen:** E2b pausiert; E4 und die Erweiterung siehe eigenes Zieldokument (Bambu H2C, Farbe, Scan, Modellieren, Skelett);
  Blender als Zusatz-Modul (Kern-PR #858) noch nicht gemergt.
