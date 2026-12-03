# 3D-Werkstatt – aus einem Bild ein 3D-Modell für deine Webseite

Die 3D-Werkstatt lässt Agenten aus einem Bild ein 3D-Modell (eine `.glb`-Datei) im eigenen Workspace erzeugen. Das Modell steht
auf dem Boden, hat eine Höhe in Metern und ist klein genug für eine Webseite. Ein Agent kann es ohne Nacharbeit in eine
three.js-Szene stellen. Alles läuft lokal, kein Bild verlässt dein Netz und es wird kein Anbieter in der Cloud benutzt.

**Wichtig vorab:** Das Modul ist in dieser Version nur die eine Hälfte. Verwaltung, Prüfung, Nachbearbeitung und die Werkzeuge
sind fertig. Die Berechnung selbst übernimmt später ein Backend auf einem Rechner mit Grafikkarte; es ist noch **keins
angeschlossen**. Solange das so ist, antwortet `image_to_3d` sofort mit dem Fehler `bild3d_no_backend`. Aufträge startest du
über Agenten; die Seite **3D-Werkstatt** im Menü zeigt sie dir und lässt dich fertige Modelle ansehen.

## Die Seite „3D-Werkstatt“

Du findest sie im Menü im Bereich **Medien** (nur für Admins, wie die Werkzeuge). Sie ist zum **Ansehen** da, nicht zum Anlegen:
Ein Bild hochladen oder einen Auftrag starten kannst du hier nicht, das macht ein Agent mit `image_to_3d`.

1. Wähle oben links dein **Projekt**. Die Seite zeigt nur **deine eigenen** Aufträge in diesem Projekt.
2. Jeder Auftrag zeigt den Bildnamen und den **Zustand**: *wartet*, *wird berechnet*, *wird abgelegt*, *fertig*,
   *fehlgeschlagen* oder *abgebrochen*. Läuft er, siehst du einen Fortschrittsbalken; die Liste aktualisiert sich dann alle
   paar Sekunden von selbst. Ist er fehlgeschlagen, steht der Grund darunter.
3. Bei einem fertigen Auftrag stehen Dreiecke, Dateigröße und ob das Modell **Farbe** hat. Klicke **Ansehen**: Das Modell
   erscheint rechts in der **3D-Ansicht**. Mit gedrückter Maustaste drehst du es, mit dem Rad zoomst du, mit der rechten
   Maustaste verschiebst du es.
4. **Herunterladen** speichert die `.glb`-Datei. **Abbrechen** gibt es nur, solange ein Auftrag noch läuft oder wartet.
5. Ist die Liste leer, steht dort ein Hinweis: Aufträge startet ein Agent mit `image_to_3d`.

Wenn die 3D-Ansicht schwarz bleibt oder eine Meldung zeigt, unterstützt dein Browser vermutlich kein WebGL. Die Datei lässt
sich trotzdem herunterladen.

## So startest du

1. Ein Admin installiert das Modul unter **Module** mit **Installieren**. Das Modul läuft nur dann sinnvoll, wenn auf dem Server
   `node` (Node.js) installiert ist, weil damit die Modelle verkleinert werden.
2. Die Werkzeuge dürfen zunächst nur Admins nutzen. Anderen Nutzern gibt ein Admin unter **Freigaben** die Funktion
   **Agentenwerkzeuge der 3D-Werkstatt** frei.
3. Schalte die Werkzeuge im Agenten ein: Öffne den Agenten, wähle den Reiter **Was darf der Agent?** und schalte den
   Bereich **3D-Werkstatt** an. Standard ist aus. Das darf nur ein Admin.
4. Frage den Agenten, ob er aus einem Bild im Workspace ein 3D-Modell machen kann. Er startet einen Auftrag und liest später
   den Stand.

## Mit Buddy und Agenten

Der Bereich **3D-Werkstatt** enthält drei Werkzeuge. Ein Agent bekommt sie nur, wenn der Bereich im Agenten eingeschaltet ist
**und** sein Besitzer die Freigabe hat (Admin oder freigegeben). Beides ist nötig, auch für Admins.

### `image_to_3d` – Auftrag starten

Legt einen Auftrag an und antwortet **sofort** mit einer Auftrags-ID. Gerechnet wird im Hintergrund, nichts blockiert den
Agenten. Eingaben:

- `image` – Pfad zum Bild im Workspace (Pflicht). PNG, JPEG oder WebP, höchstens 20 MB und 8192 Pixel je Seite.
- `prompt` – optional, eine kurze Beschreibung des Objekts (höchstens 2000 Zeichen).
- `views` – optional, bis zu drei weitere Ansichten (hinten, links, rechts) als Pfade.
- `max_triangles` – Ziel für die Zahl der Dreiecke, 1000 bis 100000, Standard 20000.
- `height_m` – Höhe des Modells in Metern, Standard 1.0.
- `quality` – `fast` (Standard) oder `good`.

Erlaubt sind nur normale Dateien im **eigenen** Workspace. Pfade mit `..`, Pfade außerhalb und Symlinks (auch auf Ordner) werden
abgelehnt. Pro Nutzer dürfen höchstens fünf Aufträge gleichzeitig warten oder laufen.

### `image_to_3d_status` – Stand, Liste, Abbruch

- Mit `job_id`: zeigt Zustand, Fortschritt, bei einem Fehler Code und Text, und bei einem fertigen Auftrag die Pfade des Ergebnisses.
- Ohne `job_id`: zeigt die Liste deiner letzten 20 Aufträge in diesem Workspace.
- Mit `action` = `cancel` und `job_id`: bricht einen wartenden oder laufenden Auftrag ab.

Du siehst nur Aufträge aus deinem eigenen Workspace. Eine fremde oder unbekannte ID bekommt dieselbe Antwort.

### `web3d_vendor` – three.js als Dateien

Kopiert three.js (Version 0.184.0) samt `GLTFLoader` sowie Meshopt-, Draco- und KTX2-Decoder nach `<ziel>/vendor/three/`
im Workspace und legt eine importmap-Vorlage dazu (`importmap.json` und `importmap.html`). Die Dateien liegen im Modul; dafür wird
nichts aus dem Netz geladen, und eine Seite braucht danach kein Netz. `target` ist ein Ordner im eigenen Workspace, zum Beispiel
`diorama`. Fehlende Ordner werden angelegt; `..` und Symlinks werden abgelehnt. Die Antwort enthält die Dateiliste, die Größe und
eine kurze Anleitung zum Laden.

## Wie ein Auftrag abläuft

1. **wartet** – der Auftrag ist angelegt. Pro Backend läuft immer nur **ein** Auftrag, die anderen warten.
2. **wird berechnet** – das Backend rechnet. Das Zeitlimit beträgt 30 Minuten ab dem Start.
3. **wird abgelegt** – das rohe Modell wird nachbearbeitet und gespeichert.
4. **fertig**, **fehlgeschlagen** oder **abgebrochen**.

Der Zustand liegt in der Datenbank. Ein Neustart des Servers verliert keinen Auftrag; ein laufender wird danach einfach
weiter abgefragt. Wurde er genau beim Übergeben unterbrochen, endet er mit einem Hinweis, dass er neu gestartet werden muss.

## Das Ergebnis

Ein fertiger Auftrag legt zwei Dateien im Ordner `models/` deines Workspace ab:

- `models/<name>.glb` – das Modell. Der Name kommt vom Bild; gibt es ihn schon, hängt die Werkstatt `-2`, `-3` an.
- `models/<name>.json` – Messwerte: Dreiecke vorher und nachher, Größe der Datei vorher und nachher, Maße (`box`), `height_m`,
  Maßstab und Dauer der Nachbearbeitung. Dort steht `postprocessed: true`, und `textured: true` mit der Texturgröße (`texture_px`),
  wenn das Modell Farbe bekommen hat.

Die Nachbearbeitung macht aus der Rohausgabe ein Webmodell:

- **Gefärbt:** Das Eingabebild wird von vorn auf das Modell gelegt und als Textur eingebettet (siehe unten bei „Gut zu wissen“,
  wie gut das ist). Das geschieht vor dem Vereinfachen. Ist das Bild nicht mehr lesbar, bleibt das Modell grau.
- **Vereinfacht** auf höchstens `max_triangles` (mit 5 % Toleranz).
- **Ausgerichtet:** Y ist oben, die Unterkante liegt auf Y = 0, die Mitte liegt bei X = 0 und Z = 0, und die Höhe entspricht
  `height_m` in Metern. Das steht als Verschiebung und Maßstab am Wurzelknoten; die Form selbst bleibt unverändert.
- **Verkleinert:** Meshopt-Kompression. Fehlende Normalen werden ergänzt. Eine Textur und ein PBR-Material, falls das Modell sie
  schon hat, bleiben erhalten.

Ein echtes Roh-Modell mit rund 410 000 Dreiecken und 7,3 MB wurde so auf rund 20 000 Dreiecke und etwa 90 KB gebracht.

## Das Modell in three.js laden

Die Modelle nutzen `EXT_meshopt_compression`. Darum braucht der `GLTFLoader` den Meshopt-Decoder, sonst lädt das Modell nicht:

1. Mit `web3d_vendor` three.js in den Ordner der Seite legen, zum Beispiel `diorama`.
2. Den Inhalt von `diorama/vendor/three/importmap.html` in das `<head>` der Seite einfügen. Die Seite liegt in `diorama/`.
3. Im Skript:

```js
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
loader.load('../models/figur.glb', (gltf) => scene.add(gltf.scene));
```

Die Seite muss über einen Webserver geöffnet werden, nicht direkt als Datei. Der Pfad zum Modell richtet sich danach, wo die Seite liegt.

## Gut zu wissen

- **Es ist noch kein Backend angeschlossen.** Ohne Backend gibt `image_to_3d` sofort `bild3d_no_backend` zurück und legt keinen Auftrag
  an. Geplant ist ein Backend mit ComfyUI auf einem Rechner mit Grafikkarte (16 GB Grafikspeicher); es kommt in einer späteren
  Etappe. Wer es einrichtet, ist ein Admin.
- **Nur lokal.** Es gibt nie einen Rückfall auf einen Anbieter in der Cloud. Bild und Prompt verlassen dein Netz nicht.
- **Modell und Lizenz.** Vorgesehen ist Hunyuan3D 2.1. Seine Lizenz (Tencent) gilt **nicht in der EU, in Großbritannien und in
  Südkorea**, auch nicht für die erzeugten Modelle. Die Nutzung geschieht auf eigene Verantwortung; das ist keine Rechtsberatung.
  Es wird kein Modell ohne Bestätigung von Größe und Lizenz geladen.
- **Farbe ist eine Näherung.** Das Modell selbst liefert nur die Form. Die Farbe kommt aus dem Eingabebild, das von vorn auf die
  nach vorn gerichteten Flächen projiziert wird. Von vorn sieht das Modell dem Bild sehr ähnlich. Die Seiten und die Rückseite
  bekommen **eine ruhige Grundfarbe**, die aus dem Objekt im Bild berechnet wird (Mittelton der Objektfarben, etwas dunkler);
  ein gespiegeltes Vorderbild gibt es dort nicht mehr. Der Übergang zur Seite ist eine harte Kante, Details auf der Rückseite
  fehlen. Hilfreich ist ein Bild, auf dem das Objekt frei steht und gut zu sehen ist.
- **Noch nicht vorhanden:** Bild hochladen und „In 3D umwandeln“ auf der Seite (das startet nur ein Agent), eine Galerie über mehrere Projekte und der Druck-Export.
- **Geteilte Grafikkarte.** Die Sperre „ein Auftrag“ gilt nur innerhalb der 3D-Werkstatt. Bild- und Videoaufträge auf derselben
  Karte sind nicht abgestimmt und können einen 3D-Lauf verdrängen.
- **Typische Meldungen:** `bild3d_no_backend` (kein Backend), `bild3d_node_missing` (`node` fehlt auf dem Server, das Modell wird
  nie unverkleinert abgelegt), `bild3d_bad_path` (Pfad nicht erlaubt), `bild3d_bad_image` (Bild zu groß, falsches Format oder
  beschädigt), `bild3d_bad_input` (ungültige Eingabe), `bild3d_queue_full` (schon fünf Aufträge aktiv), `bild3d_timeout`
  (Zeitlimit), `bild3d_forbidden` (keine Freigabe).

## Drucker (Vorbereitung)

**Wichtig vorab: Das ist noch nicht am echten Gerät getestet.** Diese Etappe (S4a) ist nur Backend und gegen ein
nachgebautes Fake-Gerät geprüft, nicht gegen einen echten Bambu Lab H3C. Was unten als „geht“ beschrieben ist, ist der
Stand nach dem Protokoll (OpenBambuAPI, MQTT/FTPS), nicht am Gerät gemessen. Bis zur echten Messung gilt alles mit
Vorbehalt.

### Was vorbereitet ist

- Admins können im Projekt einen Drucker anlegen: Name, **IP im eigenen Netz**, Seriennummer, Modell und der
  **Zugangscode** (LAN Access Code, steht am Display des Druckers). Der Zugangscode landet nie in der normalen
  Datenbank, sondern im Kern-Credential-Store, und taucht in keiner Antwort und keinem Log auf.
- Der Drucker-**Status** (Temperaturen, Fortschritt, AMS) wird alle 30 Sekunden automatisch per MQTT abgefragt.
- Eine Datei (`.3mf` oder `.gcode.3mf`) lässt sich auf den Drucker **hochladen** (FTPS).
- Ein Druck lässt sich **starten, pausieren, fortsetzen und stoppen** – aber nur über die Seite, mit ausdrücklicher
  Bestätigung (`confirm=true`, Datei und Druckplatte). Ein Agent hat dafür **kein Werkzeug** und kann nie selbst
  drucken.

### Was dafür am Drucker nötig ist (nicht bestätigt)

- Der Drucker muss im **Nur-LAN-Modus** oder **Developer-Modus** laufen, damit MQTT/FTPS lokal erreichbar sind. Ohne
  das geht nichts. Im Nur-LAN-Modus funktionieren Bambu-Handy-App und -Cloud laut Herstellerangaben nicht mehr.
- Der Host muss in einem **privaten Netz** liegen (RFC1918, Link-Local, ULA oder Loopback) – eine öffentliche Adresse
  wird vom Modul immer abgelehnt, egal was im Netz tatsächlich erreichbar wäre.
- Seit Anfang 2025 hat Bambu Lab eine **„Authorization Control“** in der Firmware: Ein Druckstart über das Netz kann
  eine zusätzliche Freigabe am Drucker selbst verlangen, auch wenn Zugangscode und Netzwerk stimmen. Ob und wie das
  beim H3C genau greift, ist **nicht bestätigt** – es kann sein, dass ein Druckstart über dieses Modul am Gerät
  trotzdem scheitert, bis diese Freigabe geklärt ist.
- Status lesen per MQTT soll laut den bekannten Quellen auch bei aktiver Authorization Control weiter gehen; auch das
  ist für den H3C nicht eigens bestätigt.

### Sicherheit

- Ein zweiter Zugangscode oder ein geändertes Zertifikat gilt immer als Fehler, nie als stilles Weiterverbinden
  (TOFU: der erste Kontakt merkt sich das Zertifikat, jede Abweichung danach bricht ab).
- Ein Agent darf Drucker nur **lesen** und Dateien **hochladen** – niemals drucken. Das ist bewusst getrennt von der
  Freigabe für die 3D-Werkstatt selbst (eigene Funktion **„Agentenwerkzeuge des Druckers“**).

*Stand: 3D-Werkstatt (bild3d) 0.2.0, 03.12.2026*
