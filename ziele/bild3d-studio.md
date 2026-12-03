# Zieldokument: 3D-Studio – Druck (Bambu H3C), Farbe, Mehrere Ansichten, Modellieren, Skelett, Scan

> **Status:** ENTWURF (Buddy, 03.12.2026), wartet auf Freigabe durch Till.
> **Baut auf:** `ziele/bild3d.md` (E1 bis E3 gebaut, E2b pausiert). Dieses Dokument **ersetzt dort E4**.
> **Auftrag (Till, 03.12.2026 21:49):** „3D-Studio erweitern und auf Bambu Lab vorbereiten“. Dazu gehören die Recherche, was mit dem
> Drucker direkt und über Bambu Lab geht, Farb-Optimierungen für den Drucker (Till: „H2C“, korrigiert auf **H3C**), 3D-Scanning, 3D-Modifikation und Modellieren
> sowie Skelett-Bearbeitung mit Editor.
> **Rahmen (Till, 30.11.):** nur lokal, keine Anbieter und keine Konten. **Task:** `44b8ec0d` (Druck-Teil `f85837f6`).
> **Recherche (03.12., mit Quellen):** `_work/bild3d-studio/r1-bambu.md`, `r2-slicer.md`, `r3-farbe.md`,
> `recherche-scan-modell-rig.md` im DEV-Workspace.

## 1. Absicht und Warum
Aus „Bild → .glb für eine Webseite“ soll eine Werkstatt werden, die ein Modell **druckfertig und farbig für den Bambu H3C**
macht und es später selbst an den Drucker schickt. Dazu kommen **Bearbeiten**, **Skelett** und **Scan**. Der Drucker kommt
in Kürze. Alles, was ohne Drucker prüfbar ist, wird vorher gebaut; die Teile, die nur am Gerät prüfbar sind, bekommen ein
Fake-Gerät für Tests und eine Abnahme am echten Drucker.

## 2. Ziele, Nicht-Ziele, Anti-Ziele
**Ziele**
- Ein Modell aus der Werkstatt wird mit einem Klick (oder einem Werkzeug-Aufruf) **druckfertig**: wasserdicht, in Millimetern,
  steht flach, optional mit Sockel oder hohl, mit Prüfbericht. Ausgabe **3MF** (dazu STL).
- **Farbe für den H3C:** Die Farben werden auf höchstens so viele Filamente reduziert, wie der Drucker gleichzeitig hat
  (H3C: 9 Werkzeuge, mit Zusatz-AMS bis 24 Materialien), kleine Farbinseln werden geglättet, und das Ergebnis ist vorher in der 3D-Ansicht zu sehen. Das 3MF trägt
  die Farben so, dass Bambu Studio sie selbst den Filamenten zuordnet.
- **Mehrere Ansichten:** Fotos oder Bilder von vorn, links, hinten (und rechts) ergeben eine bessere Form und **Farbe von
  allen Seiten**. Das behebt die heutige Schwäche (Seiten und Rückseite).
- **Drucker im LAN:** Status, Kamerabild, Datei hochladen, Druck starten – nur lokal, ohne Bambu-Cloud.
- **Bearbeiten:** skalieren, schneiden, verbinden, Text oder Logo aufbringen, Sockel, Loch, Zapfen – für Agenten als Werkzeug.
- **Skelett:** Ein Modell bekommt automatisch ein Skelett mit Gewichten; in der 3D-Ansicht lassen sich Gelenke drehen
  (Pose) und das Ergebnis wird gespeichert.
- **Scan:** Aus einer Fotoserie eines echten Gegenstands entsteht ein Modell.

**Nicht-Ziele (diese Runde):** Schneid-, Zeichen- und Präge-Werkzeuge des H3C; Bambu-Cloud, Bambu Handy, Bambu Connect; eigener Slicer;
Gewichte-Malen im Browser (erst nach dem Posen-Editor, eigenes Dokument); Animationen und Bewegungsabläufe;
Text-zu-3D-Bearbeitung per KI (nichts Reifes für 16 GB belegt, siehe 3.5).

**Anti-Ziele (wäre ein Fehlschlag, obwohl es läuft)**
- Der Zugangscode des Druckers steht im Klartext in Logs, im Chat, in Aufgaben oder im Workspace.
- Ein Agent startet einen Druck ohne Bestätigung durch einen Menschen (Heizung, Material, Zeit – echtes Risiko).
- Ein Druck startet mit dem falschen Modell, der falschen Platte oder ohne passendes Filament.
- Das 3MF sieht in der Werkstatt richtig aus, in Bambu Studio aber anders (Farben verschoben, Maßstab falsch).
- Das Werkstatt-Modul spricht ins Internet oder öffnet einen Port nach außen.
- Ein Modell, ein Werkzeug oder ein Container wird ungefragt geladen (Größe, Lizenz).

## 3. Befunde (Recherche 03.12., Quellen in den Recherche-Dateien)
### 3.1 Bambu Lab H3C (Korrektur Till 03.12. 22:05: der Drucker ist ein **H3C**, kein H2C)
- Offiziell vorgestellt am **03.11.2026**; „erster FFF-Drucker der dritten Generation“; EU-Preis 2 499 € mit AMS 3H
  (3druck.com, 03.11.2026; SimplyPrint-Kompatibilitätsseite). Herstellerseite bambulab.com/en/h3c ließ sich ohne JavaScript
  nicht lesen → Eckdaten aus Fachpresse, **nicht vom Hersteller bestätigt**.
- **SwapTek-Werkzeugwechsler mit 9 Druckwerkzeugen**, je eigener Filamentweg und eigene Heizung; Filament bleibt geladen,
  Wechsel < 6 s „bei geringer Spülmenge“ (nicht null – anders als beim Vortek-System des H2C). Pro Werkzeug bis 350 °C.
- **Verschiedene Düsengrößen im selben Druck** möglich; Werkzeuge auch zum Schneiden, Zeichnen, Prägen (laut 3druck.com).
- **AMS 3H** eingebaut: 9 Spulen, luftdicht, RFID, 2 Fächer trocknen bis 85 °C; ein älteres AMS an Werkzeug 1 erweitert auf
  **24 Materialien pro Druck**. FlexFeed-Extruder für TPU bis 75A, auch 2,85 mm.
- Bauraum **330 × 320 × 325 mm**, Kammer bis 65 °C, Wi-Fi und USB (SimplyPrint; Ethernet nicht genannt).
- Lokale Steuerung: SimplyPrint (Drittsoftware) steuert den H3C im **Nur-LAN-Modus** vollständig (Kamera, Druckstart,
  Temperaturen, Bewegung, Filamentzuordnung); Ausnahmen: Baby Stepping, Bettnivellierung, Z-Offset. Im Cloud-Modus nur
  Überwachung (Firmware ab 2025). → Starkes Indiz, dass der LAN-Weg aus 3.2 auch beim H3C geht; **am Gerät messen**.
- Bambu Studio 2.9.1 (03.11.) brachte laut Release-Notes H3C-Support (r3-farbe.md).
- Die Befunde in 3.2 bis 3.4 stammen aus der Recherche zum **H2C/H2D**; Protokoll (MQTT/FTPS/RTSPS) ist bei Bambu über die
  Modelle gleich dokumentiert, für den H3C aber einzeln **nicht bestätigt**.
### 3.2 Lokal ansteuern (Protokoll-Doku OpenBambuAPI, ha-bambulab)
- **MQTT** Port 8883, TLS, Nutzer `bblp`, Passwort = Zugangscode am Display; `device/<SN>/report` (Status),
  `device/<SN>/request` (Befehle, `pushall`, `print.project_file`).
- **FTPS** Port 990 (implizites TLS) zum Hochladen der `.gcode.3mf`; Druckstart per `print.project_file` mit `ftp:///…`.
- **Kamera** `rtsps://<IP>:322/streaming/live/1`; bei H2-Geräten erst am Display „LAN Only Liveview“ einschalten.
  Für H2C/H3C selbst **nicht bestätigt**, für H2D/H2S belegt.
- **Authorization Control** (Firmware seit Jan. 2025, „alle künftigen Modelle“): Druckstart über das Netz braucht Freigabe;
  Status per MQTT bleibt frei. Ausweg laut ha-bambulab: LAN-Modus + Developer-Modus. **Ob der Druckstart per MQTT auf dem
  H3C im LAN-/Developer-Modus geht, ist nicht bestätigt (SimplyPrint kann es laut eigener Seite) → erste Messung am Gerät.**
- Bibliotheken: `ha-bambulab` (MIT, listet H2C/H2D/H2S – H3C **nicht geprüft**, v3.0.0-beta3 vom 29.11.2026), `bambulabs_api` (MIT, H2 „nicht getestet“).
### 3.3 Slicen
- Bambu Studio hat eine Kommandozeile (`--slice`, `--export-3mf`, `--load-settings`, `--load-filaments`); die JSONs müssen
  **volle** Konfigurationen sein. Ob sie **ohne Bildschirm** läuft: **nicht bestätigt**. Lizenz AGPL-3.0 (OrcaSlicer ebenso).
- Bambu Studio **2.9.1 (03.11.) nennt H3C-Support** (Release-Notes). Im OrcaSlicer-Repo liegen H2C-Profile; **H3C-Profile
  dort nicht geprüft**.
- Ohne das nicht freie Netzwerk-Plugin druckt Bambu Studio nur über SD-Karte.
### 3.4 Farbe im 3MF (Quelltext Bambu Studio / OrcaSlicer)
- Mehrfarbe pro Dreieck steht im Attribut `paint_color` (kodierter Baum, **Format nicht gelesen**); Filament je Objekt über
  `extruder` in `Metadata/model_settings.config`.
- **Wichtig:** Standard-3MF-Farben (`m:colorgroup`, `basematerials`) liest Bambu Studio ein und legt je Farbe ein Filament an.
  Außerdem importiert Bambu Studio texturierte `.glb`/`.obj` selbst (k-means, Standard 4 Farben, Glättung).
  **Korrektur 03.12. 22:15 (Context7, Quelltext `bbs_3mf.cpp`):** Farbgruppen werden **pro Objekt** einem Extruder zugeordnet
  (`pid`/`pindex` des Objekts → `extruder`), nicht pro Dreieck; die Filamentfarbe selbst wird aus dem 3MF **nicht** übernommen.
  Pro-Dreieck-Farbe geht nur über `paint_color` (Kodierung in `TriangleSelector::serialize`: Zustände 1–2 in 4 Bit, ab 3 mit
  Präfix-Nibble; Zustand = Filament-Nummer 1-basiert).
  → Zwei Wege: **(a) je Farbe ein Teil** (Mesh nach Farbe trennen, gemeinsames Objekt, je Teil `extruder`) – robust, nur
  Standard-3MF + `model_settings.config`; **(b) `paint_color` je Dreieck** – genauer an Kanten, aber Bambu-eigenes Format.
  Start mit (a), (b) nur nach Rundlauf-Test in Bambu Studio.
### 3.5 Modellieren
- Blender 4.5 kann es ohne Oberfläche: Boolean mit neuem **Manifold-Solver**, **Voxel-Remesh** (erzeugt ein wasserdichtes Netz),
  Solidify (Wand/hohl), Text, Schnitte. Die **3D Print Toolbox** (GPL-3.0) ist eine Extension, nicht mitgeliefert; ob sie
  ohne Oberfläche läuft, ist nicht bestätigt.
- Reparatur-Bibliotheken: manifold3d (Apache-2.0), trimesh (MIT); PyMeshLab (GPL-3.0), PyMeshFix (AGPL/kommerziell
  nur mit Vertrag) → **meiden**. Die Server-Python-Umgebung hat **kein numpy** (gemessen 30.11.); Blender bringt eines mit.
- Text-/Bild-gesteuertes KI-Bearbeiten: nichts Reifes für 16 GB belegt (VoxHammer ≥ 40 GB).
### 3.6 Skelett
- **SkinTokens** (MIT, ≥ 14 GB, torch 2.7 + cu128, Ausgabe GLB) und **UniRig** (MIT, ≥ 8 GB, FBX → GLB) sind die Kandidaten.
  Beide brauchen flash-attn und eine eigene Umgebung (Container auf dem GPU-Rechner).
- Make-It-Animatable (MIT) nur für Menschenfiguren, Daten nur mit Hugging-Face-Konto → entfällt. Mixamo braucht ein Konto → entfällt.
- **Einen fertigen, offenen Skelett-Editor für three.js gibt es nicht** (nichts gefunden). three.js bringt
  `SkeletonHelper` und Skinning mit; ein Posen-Editor ist Eigenbau.
### 3.7 Scan
- Brauchbar mit Lizenz für uns: **COLMAP** (BSD, Docker-Image vorhanden), **Meshroom/AliceVision** (MPL-2.0).
  Gaussian Splatting, 2DGS, SuGaR: nur Forschung. DUSt3R/MASt3R: nicht kommerziell. VGGT kommerziell nur mit Antrag.
- **Hunyuan3D-2mv** erzeugt die Form aus mehreren Ansichten (vorn, links, hinten; ComfyUI-Kernknoten
  `Hunyuan3Dv2ConditioningMultiView` hat vorn/links/hinten/rechts). Für 2.1 ist **kein** Mehrbild-Modell belegt.
  Lizenz: Tencent, **nicht EU/UK/KR** – wie bei 2.1, das Till am 30.11. bewusst freigegeben hat. Größe von 2mv: nicht bestätigt.

## 4. Ansatz (Entscheidungen Buddy, zur Prüfung)
- **Ein Modul, mehrere Teile:** Alles bleibt im Modul `bild3d` („3D-Werkstatt“). Die Drucker-Anbindung kommt in eine eigene
  Datei-Gruppe im Modul (`printer/`), weil sie Netz und Geheimnisse hat und einzeln geprüft werden muss.
- **Blender ist die Werkbank** für Druck-Vorbereitung, Farbe und Bearbeiten (hat numpy und Manifold, läuft schon in der
  Sandbox ohne Netz). Voraussetzung: Kern-PR **#858** gemergt. Das Modul liefert **eigene bpy-Skripte** mit und ruft sie über
  die Blender-Funktion des Kerns auf. *Ob ein Modul `blender_run` direkt aufrufen darf, prüft die Bauherren-Prüfung.*
- **3MF schreiben wir selbst**: je Druckfarbe ein Teil desselben Objekts mit `extruder`-Zuordnung (Weg (a) aus 3.4).
  `paint_color` je Dreieck erst, wenn ein Rundlauf in Bambu Studio belegt ist. Alternativ kann Till ein texturiertes GLB
  direkt in Bambu Studio importieren (eingebauter Textur-Import mit k-means, Standard 4 Farben).
- **Farbe für den H3C:** Farbe je Dreieck aus der Textur (nach Verfeinerung der Dreiecke, sonst zu grob) → k-means auf
  N Farben (Standard 4, höchstens 9; mehr nur mit Zusatz-AMS und Spülen) oder auf eine **vorgegebene Filament-Palette** → kleine Inseln glätten → Vorschau als GLB
  mit Flächenfarben in der 3D-Ansicht → 3MF.
- **Slicen macht zuerst der Mensch** in Bambu Studio am PC. Headless-Slicen auf dem Server (AGPL, ohne Bildschirm unklar) wird
  erst gemessen, wenn der Drucker da ist.
- **Drucker:** eigener kleiner Client (MQTT + FTPS) im Modul, Vorbild ha-bambulab (MIT). Zugangscode im Geheimnis-Speicher des
  Kerns (welcher genau, prüft die Bauherren-Prüfung), nie im Workspace. **Druckstart nur nach Bestätigung durch einen Menschen** (Knopf auf der Seite), Agenten dürfen
  höchstens vorbereiten und Status lesen.
- **Skelett:** SkinTokens in einem eigenen Container auf dem GPU-Rechner (`.2`), nach Bestätigung von Größe und Lizenz; die
  GPU teilt es sich über die Sperre mit ComfyUI und Blender. Der Editor ist zuerst nur ein **Posen-Editor** (Gelenke anklicken
  und drehen, speichern).
- **Scan:** zuerst „Scan leicht“ über mehrere Fotos → Hunyuan3D-2mv (S3). Echte Photogrammetrie (COLMAP + Meshroom) zuletzt.

### 4.1 Oberfläche „3D-Studio“ (GUI-Konzept, Entwurf Buddy 03.12.)
Grundlage: `_work/bild3d-studio/gui/r4-tools-features.md`, `r5-gui-muster.md` (Bambu Studio Quelltext/DeepWiki, PrusaSlicer,
Blender-Handbuch, Mainsail). Nutzer-Meinungen und Meshmixer/Tinkercad/Nomad folgen (`r6`, `r7`).
**Aufbau (Muster Bambu Studio + Blender):**
- **Oben: Reiter für die Arbeitsbereiche** – `Modelle` · `Erzeugen` · `Druck vorbereiten` · `Druckfarben` · `Bearbeiten` ·
  `Drucker` · später `Skelett`. Wie die Reiter Prepare/Preview/Device in Bambu Studio (`MainFrame.cpp`).
- **Mitte: eine gemeinsame 3D-Szene** (three.js, OrbitControls). Ein Reiterwechsel tauscht nur Werkzeuge und Seitenleisten,
  das Modell wird nicht neu geladen. Druckbett des H3C (330 × 320 mm) als Raster mit Maßen; Kamerasichten 0–6 wie PrusaSlicer.
- **Links: Werkzeugleiste je Reiter** (Blender-Muster), **rechts: Eigenschaften** des gewählten Werkzeugs und des Modells
  (Maße in mm, Dreiecke, wasserdicht ja/nein, Farben).
- **Unten: Auftragsleiste** – laufende Server-Aufträge mit Fortschritt (Erzeugen, Vorbereiten, Farben) und Abbruch.
- **Vorher/Nachher-Schalter** in der Szene (Original gegen Ergebnis), **Rückgängig/Wiederholen** für alles im Browser.
**Je Reiter:**
- `Modelle`: Galerie der Ergebnisse im Projekt (Vorschaubild, Datum, Maße), Öffnen, Herunterladen (GLB/3MF/STL), Löschen.
- `Erzeugen`: Bild hochladen oder wählen, optional weitere Ansichten (vorn/links/hinten/rechts als vier Felder), Höhe,
  Dreiecke, Qualität → Auftrag (S0, später S3).
- `Druck vorbereiten`: Größe in mm (mit Schloss für Seitenverhältnis), auf die Platte legen („flach auf Fläche“ per Klick auf
  eine Fläche), Sockel, hohl mit Wandstärke, „wasserdicht machen“ mit Detailstufe → Prüfbericht als Ampel (S1).
- `Druckfarben`: Anzahl Farben (1–9) oder **Filamente vom Drucker übernehmen** (AMS-Farben, sobald S4 läuft); Palette rechts
  mit Farbfeldern und Anteil in %; Werkzeuge links wie Bambu Studio: **Pinsel** (Kreis/Kugel), **Smart-Fill** (Winkel-Schieber),
  **Eimer**, **Höhenbereich** (von–bis mm), **Farbe entfernen**; Schnittansicht zum Malen innen. Ergebnis „Als 3MF speichern“ (S2).
  Bausteine: `three-mesh-bvh` (MIT, Beispiele Triangle painting, Lasso).
- `Bearbeiten`: Schneiden (Ebene in der Szene ziehen, optional Zapfen), Text prägen/erhaben, Spiegeln, Skalieren/Drehen
  (Gizmo), Teile verbinden. **Vorschau als Geist** im Browser (`three-bvh-csg` MIT bzw. `manifold-3d` Apache-2.0),
  „Anwenden“ rechnet sauber auf dem Server mit Blender (S5).
- `Drucker`: Karte je Drucker mit Statusring (Fortschritt), Temperaturen, Werkzeug-/AMS-Belegung, Kamera als Kachel und
  Vollbild, Fehlerliste. **Druck starten** nur über Dialog mit Datei, Platte, Filament-Zuordnung und ausdrücklicher Bestätigung;
  gefährliche Knöpfe gesperrt, solange gedruckt wird (Mainsail-Muster). Drucker anlegen mit IP, Seriennummer, Zugangscode (S4).
- `Skelett` (S6): Gelenke als Kugeln, Klick wählt, Drehen per Gizmo, Posen speichern, „Pose einfrieren“.
**Aus Nutzerkritik an Bambu Studio gelernt** (`_work/bild3d-studio/gui/r6-meinungen.md`, Bambu-Forum/GitHub 2023–2026):
- Farbauswahl „läuft aus“ bei feinen Netzen → bei uns **Maske/Grenzen**: bemalte Bereiche lassen sich sperren, Smart-Fill
  stoppt an gesperrten Flächen; Vorschau der Füllung vor dem Anwenden (forum t/252208).
- Smart-Fill-Winkel springt zurück (Issue #11006) → **Werkzeugeinstellungen bleiben je Werkzeug erhalten** (auch über Neuladen).
- Textur-Import zwingt bei jedem Mal zum Umstellen (t/258389) → **gemerkte Standardwerte** und „**geladene Filamente des
  Druckers verwenden**“ als Ein-Klick-Option.
- Objekte verrutschen beim Drehen der Kamera (t/252208) → **Schloss** je Modell und für die ganze Platte.
- Spülmenge/Abfall wird stark kritisiert (t/128809) → Farbanzeige mit **Hinweis auf Farbwechsel je Schicht** (später, nach
  Messung am H3C; beim H3C wenig Spülen, aber nicht null).
- Bambu Studio hat Gizmos für Schneiden, Hohl, Vereinfachen, Text, SVG, Boolean (Quelltext `GLGizmosManager.cpp`);
  Zapfen/Dübel beim Schneiden dort nicht gefunden → bei uns optional in S5.
- Nicht belegt: Meinungen zu Gerät-Reiter und Höhenbereich, OrcaSlicer, Reddit (403); Funktionsumfang Meshmixer, Tinkercad,
  Nomad, 3D Builder (Abrufbudget). Für das Konzept nicht nötig; bei Bedarf nachrecherchieren.
**Bedienung:** Tastenkürzel-Hilfe (Overlay), deutsch, laienfreundliche Texte, jede Server-Aktion als Auftrag mit Fortschritt.
**Technik:** Seite bleibt im Modul (`bild3d/frontend`), kein Kern-Umbau. Die Szene wird ein eigener Baustein, die Reiter
eigene Dateien (Dateien klein halten). Große Rechnungen nur auf dem Server; der Browser zeigt und malt.

## 5. Etappen (Reihenfolge nach Nutzen; jede einzeln abnehmbar)
- **S0 – Lücke schließen:** Auf der Seite „3D-Werkstatt“ einen Auftrag starten (Bild wählen, Höhe, Dreiecke, „In 3D umwandeln“).
- **S1 – Druckfertig (ohne Drucker):** Werkzeug `print_prepare` und Knopf „Für den Druck vorbereiten“: wasserdicht
  (Voxel-Remesh, Auflösung wählbar), Maßstab in mm, flach auf die Platte, optional Sockel und hohl mit Wandstärke,
  Prüfbericht (wasserdicht, Volumen, Maße, dünnste Wand, passt aufs H3C-Bett), Export 3MF + STL.
- **S2 – Farbe für den H3C:** Werkzeug `print_colors` und Ansicht „Druckfarben“: N Farben oder Palette, Glätten,
  Vorschau, 3MF mit Farbgruppen. Abnahme in Bambu Studio durch Till (Farben kommen als Filamente an).
- **S3 – Mehrere Ansichten:** `image_to_3d` mit `views` (links, hinten, rechts) → Hunyuan3D-2mv-Ablauf; Farbe von allen Seiten
  (jede Ansicht färbt die zu ihr zeigenden Flächen). Braucht Modell-Laden nach Bestätigung.
- **S4 – Drucker im LAN (vorbereitet, Abnahme am Gerät):** Drucker eintragen (IP, Seriennummer, Zugangscode), Status
  (Temperaturen, Fortschritt, AMS-Farben), Kamerabild, Datei hochladen, Druck starten mit Bestätigung, abbrechen und pausieren.
  Tests gegen ein **Fake-Gerät** (MQTT + FTPS lokal). Danach: AMS-Farben des Druckers als Palette für S2.
- **S5 – Bearbeiten:** Werkzeuge für Agenten: skalieren, schneiden (Ebene, mit Zapfen), verbinden, Text/Logo prägen, Loch,
  Spiegeln; auf der Seite die häufigsten als Knöpfe.
- **S6 – Skelett:** Container SkinTokens auf `.2`, Werkzeug `auto_rig` → GLB mit Skelett; Seite zeigt das Skelett, Gelenke
  lassen sich drehen (Posen-Editor), Pose speichern, „Pose für den Druck einfrieren“ (Pose → festes Modell → S1).
- **G1 – Oberfläche Grundgerüst:** Reiterleiste, gemeinsame Szene mit H3C-Druckbett, Werkzeugleiste/Eigenschaften-Rahmen,
  Auftragsleiste, Reiter `Modelle` und `Erzeugen` (übernimmt die heutige Seite und S0). Danach bekommt jede Etappe ihren Reiter:
  S1 → `Druck vorbereiten`, S2 → `Druckfarben` (zuerst Anzeige + Palette, dann **G2 Farbmalen** mit Pinsel/Smart-Fill/Eimer/
  Höhenbereich), S4 → `Drucker`, S5 → `Bearbeiten`, S6 → `Skelett`.
- **S7 – Scan:** Fotoserie hochladen → COLMAP + Meshroom-Container auf `.2` → Modell → S1. Eigenes kleines Zieldokument nach S6.

## 6. Abnahme-Punkte (Entwurf)
- **T0** Auf der Seite startet ein Auftrag; er erscheint in der Liste; ohne Rechte 403 (Test mit Gegenprobe).
- **T1** `print_prepare` macht aus der Hunyuan-Probe (`_work/bild3d-probe/h21.glb`) ein wasserdichtes Netz (Prüfung: jede Kante an
  genau zwei Flächen), Höhe genau wie verlangt in mm (±0,1 mm), Unterseite auf Z=0, 3MF lädt in einem unabhängigen Leser
  (z. B. trimesh im Test-venv); Bericht nennt Volumen und Maße.
- **T2** `print_colors` mit N=4: höchstens 4 Farben im 3MF, keine Farbinsel unter der Mindestgröße; Vorschau-GLB zeigt dieselben
  Farben wie das 3MF (Test vergleicht). **Till öffnet das 3MF in Bambu Studio** und sieht die Farben als Filamente (Screenshot).
- **T3** Mit drei Ansichten ist die Rückseite farbig und passt zum hinteren Bild (Vision-Urteil + Till), Form nicht schlechter
  als mit einem Bild.
- **T4** Fake-Gerät: Status lesen, Upload, Druckstart nur nach Bestätigung (Agent bekommt Verweigerung), Zugangscode taucht
  in keinem Log und keiner Antwort auf (Test durchsucht Logs). **Am echten H3C:** Status, Kamera, Upload, Druckstart
  gemessen – wenn der Start an der Authorization Control scheitert, steht das ehrlich im Bericht und der Weg „SD-Karte /
  Bambu Studio“ bleibt.
- **T5** Schneiden und Verbinden liefern wasserdichte Teile; Text ist sichtbar geprägt (Vision).
- **T6** Ein Hunyuan-Modell einer Figur bekommt ein Skelett; in der Ansicht lässt sich ein Arm drehen; die gespeicherte Pose
  lädt wieder; „Pose einfrieren“ ergibt ein wasserdichtes Modell.
- **T7** (eigenes Dokument) Scan einer Fotoserie ergibt ein Modell.
- **T8** Pro Etappe Reviewer; **Sicherheits-Review Pflicht für S4** (Netz, Geheimnis, Druckstart) und für jeden neuen Container (S3, S6, S7).
- **T9** Hilfe-Artikel nach `ziele/hilfe-aktuell.md` je Etappe nachgeführt.

## 7. Offene Fragen an Till
1. **Blender #858 mergen?** S1, S2 und S5 bauen darauf. (Der rote CI-Job lag an `haushaltsbuch`, nicht an Blender; neu gestartet.)
2. **Hunyuan3D-2mv laden** (gleiche Tencent-Lizenz wie 2.1, Größe noch nicht bekannt) – ja?
3. **Nur-LAN-Modus am H3C:** Dann gehen Bambu-Handy-App/Cloud nicht mehr (laut ha-bambulab, SimplyPrint). Ist das ok, oder soll der
   Drucker im normalen Modus bleiben und wir lesen nur den Status?
4. **Slicen:** Reicht dir zuerst „3MF aus der Werkstatt → Bambu Studio am PC“? Headless-Slicen erst nach Messung am Gerät.
5. **Skelett – wofür?** Figuren posieren und dann drucken, oder bewegen für Web und Video? (Ändert, wie weit der Editor geht.)
6. Reihenfolge S0 → S1 → S2 → S3 → S4 → S5 → S6 → S7 so ok?
