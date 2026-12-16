# 3D-Werkstatt – aus einem Bild ein 3D-Modell, für Webseite und 3D-Druck

Die 3D-Werkstatt macht aus einem Bild ein 3D-Modell (eine `.glb`-Datei) im eigenen Workspace. Das Modell steht auf dem
Boden und hat eine Höhe in Metern, damit es ohne Nacharbeit in eine three.js-Szene passt. Für den 3D-Druck bereitest du es
druckfertig vor (wasserdicht, Höhe in mm, Sockel). Alles läuft lokal, kein Bild verlässt dein Netz und es wird kein Anbieter
in der Cloud benutzt.

**Wichtig vorab:** Die Berechnung „Bild → 3D“ übernimmt ein Backend auf einem Rechner mit Grafikkarte (lokale
Medien-Runtime). Ist keins eingerichtet, meldet die Seite beim Start „Es ist kein 3D-Backend eingerichtet“ (Fehler
`bild3d_no_backend`). „Druck vorbereiten“ braucht Blender auf dem Server (System → Erweiterungen → „3D / Blender“).

## Die Seite „3D-Werkstatt“

Du findest sie im Menü im Bereich **Medien** (nur für Admins, wie die Werkzeuge). Sie ist als 3D-Studio aufgebaut:

- **Ganz oben** wählst du das **Projekt**. Daneben steht die **Modell-Leiste**: jedes Modell als kleines Feld mit farbigem
  Punkt (grün fertig, blau läuft mit Prozent, gelb wartet, rot fehlgeschlagen). Ein Klick legt es in die Szene. **+ Neu**
  springt zu **Erzeugen**. Beim Öffnen ist das neueste fertige Modell schon gewählt.
- **Darunter** die Arbeitsbereiche: **Erzeugen**, **Druck vorbereiten**, **Druckfarben** und **Bearbeiten** (beide „bald“,
  nur ein Hinweis; Druckfarben gehen bis dahin über das Werkzeug `print_colors`), **Drucker** und **Alle Aufträge**.
- **In der Mitte** die 3D-Szene. Bezug ist das **Druckbett des Bambu Lab H3C**: Platte 330 × 320 mm mit Raster alle 10 mm
  (jede 50-mm-Linie heller) und der Bauraum 325 mm hoch als Drahtrahmen. Das Modell steht mittig auf dem Bett, immer in
  **Druckgröße**: das druckfertige Ergebnis in echten mm, sonst das Original in der eingestellten Druckhöhe (Standard
  80 mm). Ziehen dreht, das Mausrad zoomt, die rechte Maustaste verschiebt. **Modell groß** / **Ganzes Bett** (oder Taste
  **F**) wechselt, ob die Kamera das Modell oder das ganze Bett zeigt. Die Knöpfe **0–6** (oder die Tasten 0–6) springen zu
  festen Ansichten: 0 schräg, 1 oben, 2 unten, 3 vorn, 4 hinten, 5 links, 6 rechts.
- **Läuft etwas** mit dem gewählten Modell (Umwandeln oder Vorbereiten), steht das als Meldung oben in der Szene, beim
  Umwandeln mit Fortschrittsbalken. Ist es fertig, erscheint das Modell an derselben Stelle.
- **Links** die Werkzeuge des Arbeitsbereichs. **Rechts** in jedem Bereich zwei Kästen:
  - **Modell**: Name, Größe in der Szene (Breite × Tiefe × Höhe in mm), die **Größe der Datei** für Webseiten (z. B. 20 cm
    oder 1 m), Dreiecke, Farbe und ob es aufs H3C-Bett passt (gedreht mitgerechnet, höchstens 325 mm hoch).
  - **Für den Druck**: Stand der Vorbereitung – „Noch nicht vorbereitet“, „wird vorbereitet“, das Ergebnis mit farbigen
    Punkten (grün = gut, rot = Problem: wasserdicht, passt aufs Bett, Sockel, Hohl), Größe und Volumen, Warnungen und die
    Downloads **3MF**, **STL** und **JSON**. Schlägt eine Vorbereitung fehl, steht der Grund oben und das **letzte gute
    Ergebnis** bleibt darunter. Der Knopf **Für den Druck vorbereiten …** bzw. **Neu vorbereiten …** öffnet den Bereich.
- **Unten** die **Auftragsleiste**: Umwandeln- und Vorbereiten-Aufträge des Projekts, laufende zuerst. Mit **×**
  (**Abbrechen**) brichst du einen laufenden Auftrag ab. Läuft etwas, aktualisiert sich die Seite alle paar Sekunden.

Die Seite zeigt nur **deine eigenen** Aufträge im gewählten Projekt. Bleibt die Szene leer oder zeigt sie eine Meldung,
kann dein Browser vermutlich kein WebGL; Herunterladen geht trotzdem.

### Erzeugen

1. **Bild auswählen …** (PNG, JPEG oder WebP hochladen) **oder** unten auf ein Bild aus dem Projekt klicken. Die Bilder
   im Projekt stehen als kleine Vorschaubilder mit Dateinamen in einem eigenen Feld, **in dem du mit dem Mausrad
   scrollst** (bei mehr als acht Bildern mit Suchfeld). Das Feld nimmt den freien Platz der Leiste ein; Einstellungen
   und **In 3D umwandeln** bleiben darunter sichtbar. Vorschaubilder laden erst, wenn sie ins Feld scrollen. Das
   gewählte Bild ist blau umrandet und steht oben groß; ein zweiter Klick hebt die Wahl wieder auf. Die Vorschauen
   rechnet der Server klein, das Originalbild bleibt unverändert. Es werden höchstens die 200 neuesten Bilder gezeigt.
2. **Höhe des Modells** in cm (Größe der Datei für Webseiten; die Druckhöhe stellst du später in mm ein), **Dreiecke**
   (1 000 bis 100 000) und **Qualität** (*Schnell* oder *Gut*).
3. **In 3D umwandeln** startet den Auftrag. Er ist sofort oben gewählt, die Szene zeigt den Fortschritt und danach das
   Modell auf dem Bett.

### Druck vorbereiten

Gilt für das oben gewählte, fertige Modell. Du stellst ein:

- **Höhe der Figur** in mm (1 bis 325). Das ist die Höhe ohne Sockel; ein Sockel kommt dazu (80 mm + 2 mm Sockel = 82 mm).
  Die Szene zeigt das Modell sofort in dieser Höhe.
- **Sockel** in mm (0 = keiner), **Hohl, Wandstärke** in mm (0 = massiv) und **Detail beim Schließen** (kleiner = feiner,
  dauert länger; 0,4 mm ist ein guter Wert).

**Für den Druck vorbereiten** rechnet auf dem Server mit Blender; den Stand siehst du rechts unter **Für den Druck**.
Gibt es ein fertiges Ergebnis, erscheint unten links in der Szene **Vorher / Nachher**: *Nachher* zeigt das vorbereitete
Modell, *Vorher* das Original in derselben Höhe. **Rückgängig** und **Wiederholen** (unten rechts in der Szene, oder
Strg+Z / Strg+Y außerhalb der Eingabefelder) nehmen Änderungen an den Einstellungen zurück. Beim Wählen eines Modells
übernimmt das Formular die Werte seiner letzten Vorbereitung.

### Drucker

Zeigt deine eingetragenen Drucker mit dem zuletzt gelesenen Zustand: Auftrag (Dateiname), Fortschritt und Restzeit,
Schicht, Düse, Bett und Kammer in °C, Platte, Kammerlicht, Fehler und HMS-Meldungen mit deutschem Text und die
AMS-Belegung (je Slot Farbe, Material und Rest in %; der Slot, der gerade in der Düse steckt, ist hervorgehoben).
Während eines Drucks steht die **Phase** auf Deutsch da (z. B. „Düsen-Versatz kalibrieren“, „Heizbett vorheizen“); im
Leerlauf fehlt die Zeile. Das **Hotend-Regal** zeigt die 9 Düsenplätze wie am Display: Nummer, Farbfleck der geladenen
Farbe oder „leer“, Flow-Kürzel (S = Standard, HF = High Flow, TPU) und die Quelle (S1–S9 = AMS-Slot); Typcode und
Verschleiß stehen im Tooltip.
**Kamerabild** holt ein einzelnes Standbild der Druckerkamera (kein Dauerstrom).
**Steuerung** (mit gespeichertem Zugangscode): **Licht an/aus** schaltet das Kammerlicht. Läuft ein Druck, gibt es
**Pause**, **Abbrechen** und die **Tempo**-Auswahl (Leise, Normal, Sport, Turbo); pausiert er, **Weiter** statt Pause.
**Abbrechen** fragt vorher nach („Druck wirklich abbrechen?“) – erst „Ja, abbrechen“ schickt den Befehl, der Druck ist
danach verloren. Diese Knöpfe gehen nur mit deiner Anmeldung im Browser, nicht über API-Schlüssel; Agenten haben dafür
kein Werkzeug. Die Änderung zeigt der Status beim nächsten Abruf.
**Verbindung prüfen** fragt den Drucker im LAN ab und aktualisiert den Zustand; dafür muss ein Zugangscode gespeichert
sein. **Drucker anlegen** öffnet eine Maske mit Name, IP-Adresse (nur im eigenen Netz), Seriennummer und
**Zugangscode** (Passwortfeld, LAN-Zugangscode vom Druckerdisplay). Der Code wird verschlüsselt im Zugangsdaten-Speicher
abgelegt und nie wieder angezeigt; ohne Drucker steht die Maske gleich offen. Knöpfe für Prüfung und Druckstart hat
der Reiter noch nicht; die Schnittstelle dafür steht (siehe „Drucker: Prüfung vor dem Druck“ unten), die eigene
Drucker-Seite folgt.

**Meldungen auf der Vitrine:** Ist das Modul Vitrine installiert, erscheint dort eine Karte, wenn ein Druck fertig ist
(„Drucker: <Auftrag> fertig“), abgebrochen wurde oder fehlschlägt, und bei jeder neuen Fehler-/HMS-Meldung des Druckers
(z. B. „mögliche Spaghetti entdeckt“). Jede Meldung kommt nur einmal, auch nach einem Neustart nicht erneut. Discord oder
Mail gibt es dafür nicht.

### Alle Aufträge

Die ausführliche Liste: Bildname, **Zustand** (*wartet*, *wird berechnet*, *wird abgelegt*, *fertig*, *fehlgeschlagen*,
*abgebrochen*), bei Fehlern der Grund, bei fertigen Dreiecke, Dateigröße und Farbe, dazu **Ansehen**, **Herunterladen**
(`.glb`) und **Abbrechen**.

## So startest du

1. Ein Admin installiert das Modul unter **Module** mit **Installieren**. Das Modul läuft nur dann sinnvoll, wenn auf dem Server
   `node` (Node.js) installiert ist, weil damit die Modelle verkleinert werden.
2. Die Werkzeuge dürfen zunächst nur Admins nutzen. Anderen Nutzern gibt ein Admin unter **Freigaben** die Funktion
   **Agentenwerkzeuge der 3D-Werkstatt** frei.
3. Schalte die Werkzeuge im Agenten ein: Öffne den Agenten, wähle den Reiter **Was darf der Agent?** und schalte den
   Bereich **3D-Werkstatt** an. Standard ist aus. Das darf nur ein Admin.
4. Öffne die Seite **3D-Werkstatt** und starte unter **Erzeugen** einen Auftrag – oder frage den Agenten, ob er aus
   einem Bild im Workspace ein 3D-Modell machen kann. Er startet einen Auftrag und liest später den Stand.

## Mit Buddy und Agenten

Der Bereich **3D-Werkstatt** enthält sechs Werkzeuge (`image_to_3d`, `image_to_3d_status`, `web3d_vendor`, `print_colors`,
`print_prepare`, `print_prepare_status`); die fünf Drucker-Werkzeuge (`printer_list`, `printer_status`, `printer_upload`, `printer_camera`, `printer_precheck`) haben eine eigene Freigabe (siehe „Drucker“). Ein Agent bekommt sie nur, wenn der Bereich im Agenten eingeschaltet ist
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

### `print_colors` – Druckfarben für den 3D-Druck

Nimmt ein fertiges, texturiertes Modell (`.glb` im Workspace, zum Beispiel aus `image_to_3d`) und teilt es in höchstens
neun **Druckfarben** auf, so wie ein Mehrfarben-3D-Drucker sie braucht (ein Filament je Teil). Ergebnis sind drei Dateien
im Ordner `models/`:

- `<name>.colors.3mf` – zum Öffnen in Bambu Studio (oder einem anderen Slicer, der 3MF liest).
- `<name>.colors.glb` – eine Vorschau mit den Flächenfarben statt der Fototextur (zum Ansehen im Browser oder in der
  3D-Ansicht der Werkstatt).
- `<name>.colors.json` – je Farbe Hexcode, Anzahl Dreiecke, Fläche in mm² und Flächenanteil in Prozent.

Eingaben:

- `model` – Pfad zum texturierten GLB im Workspace (Pflicht).
- `colors` – Anzahl Druckfarben, 1 bis 9 (Standard 4). Die Farben werden automatisch aus der Textur ermittelt
  (k-means, perzeptuell in Lab statt in RGB).
- `palette` – statt `colors`: eigene Filamentfarben als Hexcode (`#rrggbb`), höchstens 9. Jedes Dreieck bekommt die
  nächstliegende Farbe aus dieser Liste.
- `min_island_mm2` – optional: ab welcher Fläche eine Farbinsel bestehen bleibt, sonst bekommt sie die Farbe der
  Nachbarfläche mit der längsten gemeinsamen Grenze. Standard: 1 % der Gesamtfläche des Modells.
- `height_mm` – optional: Höhe des gedruckten Modells in mm. Ohne Angabe wird die Höhe aus der `.json`-Datei des
  Eingabemodells übernommen (falls vorhanden) oder 100 mm.
- `print_model` – **für den Druck empfohlen**: Pfad zur `.stl` aus `print_prepare` (gleiche Höhe). Das farbige Modell
  aus `image_to_3d` ist nicht ganz geschlossen; Bambu Studio meldet dann „open edges“. Mit `print_model` werden die
  Farben auf das geschlossene Druckmodell übertragen (jedes Dreieck bekommt die Farbe der nächstgelegenen Stelle).
  Reihenfolge also: erst `print_prepare`, dann `print_colors` mit `print_model`.

**So trägt das 3MF die Farben:** Ein Objekt, die Farbe steht an **jedem Dreieck** im Standard-3MF-Format (Farbgruppe
`m:colorgroup`). Bambu Studio sagt beim Öffnen: „Die 3MF-Datei stammt nicht von Bambu Lab, nur Geometrie- und Farbdaten
werden geladen“ – das ist so gewollt, wir geben uns nicht als Bambu-Programm aus. Bambu Studio ordnet die Farben dann
den Filamenten zu; **welches echte Filament** du auf welche Farbe legst, stellst du dort ein.

**Geprüft (04.12.2026):** Mit Bambu Studio 2.9.2 (Kommandozeile) geladen und neu gespeichert: Maße stimmen,
**geschlossen** (keine offenen Kanten), ein Teil. **Nicht geprüft:** ob die Farben in der Oberfläche als Filamente
ankommen – die Kommandozeile wertet Farben fremder 3MF nicht aus (nur die Oberfläche). Das prüft Till beim Öffnen.

### `print_prepare` und `print_prepare_status` – für den Druck vorbereiten

Macht aus einem Modell (`.glb` im Workspace) eine **druckfertige** Datei. Das läuft mit Blender auf dem Server und braucht
das Zusatz-Modul **„3D / Blender“** (System → Erweiterungen). Fehlt es, sagt das Werkzeug das.

`print_prepare` startet einen Auftrag und gibt sofort eine Nummer zurück. Mit `print_prepare_status` siehst du den Stand
und am Ende den Bericht. Es läuft immer nur ein solcher Auftrag gleichzeitig, weitere warten.

Eingaben:

- `model`: Pfad zum GLB (Pflicht). Auch die fertigen, verkleinerten Modelle aus `image_to_3d` gehen.
- `height_mm`: Höhe der **Figur** in Millimetern, 1 bis 325 (Pflicht).
- `voxel_mm`: Feinheit, 0,1 bis 5 mm (Standard 0,4). Das Modell wird in dieser Rastergröße **neu aufgebaut**. Dadurch
  wird es sicher geschlossen (wasserdicht), aber **Details, die kleiner als dieser Wert sind, gehen verloren**.
  Kleiner heißt genauer, aber langsamer und mehr Dreiecke.
- `base_mm`: optional ein Sockel unter der Figur, 0 bis 20 mm. Der Sockel **kommt zur Höhe dazu**: Bei 80 mm Figur und
  2 mm Sockel ist das Ganze 82 mm hoch.
- `hollow_mm`: optional hohl mit dieser Wandstärke, 0 bis 10 mm. **Nur wenn es sauber geht.** Bleiben dabei offene
  Kanten übrig, bleibt das Modell massiv und der Bericht sagt „hohl nicht sauber möglich – massiv belassen“.
  An unserer Testfigur war das so, hohl ist also eher die Ausnahme.

Ergebnis im Ordner `print/`: `<name>.stl`, `<name>.3mf` und `<name>.print.json` (Bericht). Der Bericht nennt:
wasserdicht ja/nein, Anzahl offener Kanten, Volumen, Maße, Höhe der Figur, Dreiecke, ob es auf das Druckbett des
Bambu H3C passt (330 × 320 × 325 mm), ob Sockel und hohl umgesetzt wurden, dazu Warnungen.

**Ehrlich gesagt:** Getestet mit echtem Blender an einer Testfigur (80 mm: geschlossen, mit Sockel geschlossen, hohl
fiel auf massiv zurück). **Gedruckt wurde noch nicht**, der Drucker ist noch nicht da.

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
- **Noch nicht vorhanden:** eine Galerie über mehrere Projekte, Farbmalen und Bearbeiten auf der Seite (Reiter „bald“) und Drucken starten.
- **Geteilte Grafikkarte.** Die Sperre „ein Auftrag“ gilt nur innerhalb der 3D-Werkstatt. Bild- und Videoaufträge auf derselben
  Karte sind nicht abgestimmt und können einen 3D-Lauf verdrängen.
- **Typische Meldungen:** `bild3d_no_backend` (kein Backend), `bild3d_node_missing` (`node` fehlt auf dem Server, das Modell wird
  nie unverkleinert abgelegt), `bild3d_bad_path` (Pfad nicht erlaubt), `bild3d_bad_image` (Bild zu groß, falsches Format oder
  beschädigt), `bild3d_bad_input` (ungültige Eingabe), `bild3d_queue_full` (schon fünf Aufträge aktiv), `bild3d_timeout`
  (Zeitlimit), `bild3d_forbidden` (keine Freigabe).

## Drucker: hochladen, prüfen, drucken

Am echten Bambu Lab H3C (ohne SD-Karte, LAN- und Developer-LAN-Modus an) am 16.12.2026 gemessen: Status, AMS,
Kamera, Upload und Druckstart funktionieren lokal, ohne Bambu-Cloud.

### Was geht

- Admins legen einen Drucker an: Name, **IP im eigenen Netz**, Seriennummer, Modell und der **Zugangscode** (LAN
  Access Code vom Display). Der Code liegt nur im Zugangsdaten-Speicher und taucht in keiner Antwort und keinem Log auf.
- Der **Status** (Temperaturen, Fortschritt, AMS, Hotends, Fehler) wird alle 30 Sekunden per MQTT abgefragt.
- **Hochladen** (`.3mf`/`.gcode.3mf` aus dem Projekt-Workspace) geht standardmäßig über den **Datei-Tunnel TCP 6000**
  in den internen Speicher des Druckers. Das braucht **keine SD-Karte**. Der alte Weg über FTPS (Port 990) ist nur
  noch für Drucker mit SD-Karte da (`transport: ftps`); ohne SD-Karte lehnt der H3C ihn ab (553).

### Prüfung vor dem Druck

Bevor gedruckt wird, prüft das Modul die Datei gegen den Drucker, **wie er gerade ist** (Status frisch abgefragt):

- Je Filament steht in der Datei, welche Düse es druckt (Düse = `group_id`+1). Diese Düse muss es geben, sie muss
  **geladen** sein und die **geladene Farbe** muss zur Filamentfarbe passen.
- Die **Hotend-Typen** der Datei (Standard, High Flow, TPU) müssen den eingebauten entsprechen, sonst bricht der Drucker
  ab (Fehler `0500_80D0`).
- Die Datei muss für den H3C gesliced sein (`printer_model_id` = `N10`) und die **Prüfsumme** des G-Codes muss stimmen.
- Der Drucker darf nicht gerade drucken.
- Speist eine Düse ein Filament nicht aus dem AMS 3H, ist das ein Problem (die Zuordnung zum Slot wäre unbekannt).

Ergebnis ist eine Liste „Filament → Düse → geladen?“ mit **grün** oder **rot** und den Problemen in Klartext, z. B.
„Filament 3 (#FCE300) → Düse 4: LEER“. Hinweise wie eine andere Zahl von Hotend-Plätzen oder eine unbekannte
Druckplatte (dann wird „Textured PEI“ angenommen) sperren nicht, stehen aber dabei.
Steht die Modell-ID falsch, legt die Prüfung mit „patchen“ eine Kopie `<name>_n10.gcode.3mf` **neben** der Datei an
und prüft diese; das Original bleibt unverändert.

### Drucken

Ein Druck startet **nur** über die Seite mit deinem Login (nicht mit einem API-Schlüssel), **nur** mit ausdrücklicher
Bestätigung **und nur bei grüner Prüfung**. Der Start prüft dieselbe Datei noch einmal live, lädt genau diese Datei
über den Tunnel hoch und startet sie (`brtc://emmc/<name>`). Die Zuordnung Filament → AMS-Slot (`ams_mapping`) und die
Druckplatte kommen dabei automatisch aus der Prüfung. Ist sie rot, wird **nichts** hochgeladen und **nichts** gestartet
(Fehler `bild3d_printer_precheck_failed` mit der Problemliste).

Pausieren, Fortsetzen und Stoppen gehen ebenfalls nur mit Login.

### Was am Drucker nötig ist

- **LAN-Modus** und **Developer-LAN-Modus** müssen an sein, sonst nimmt der Drucker keine Steuerbefehle an.
- Der Drucker muss in einem **privaten Netz** liegen; eine öffentliche Adresse wird immer abgelehnt.

### Sicherheit

- Ein zweiter Zugangscode oder ein geändertes Zertifikat gilt immer als Fehler, nie als stilles Weiterverbinden
  (TOFU: der erste Kontakt merkt sich das Zertifikat, jede Abweichung danach bricht ab).
- Alle drei Verbindungen (MQTT 8883, Tunnel 6000, FTPS 990) prüfen dasselbe gemerkte Zertifikat des Druckers.
- Ein Agent darf Drucker nur **lesen**, Dateien **hochladen** und **prüfen** (`printer_precheck`) – niemals drucken.
  Ein Werkzeug zum Starten gibt es absichtlich nicht. Das ist getrennt von der Freigabe für die 3D-Werkstatt selbst
  (eigene Funktion **„Agentenwerkzeuge des Druckers“**).

*Stand: 3D-Werkstatt (bild3d) 0.9.0, 16.12.2026*
