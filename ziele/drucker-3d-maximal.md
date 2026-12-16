# Anhang zu `drucker-3d.md`: Was `bild3d` maximal können kann („wie Bambu Studio, aber lokal + Agent“)

Stand 16.12.2026, Buddy. Quellen: GitHub (gelesen, nichts kopiert), eigene Messungen am H3C.

## A. Was es draußen gibt (Lizenz entscheidet, was wir nehmen dürfen)

| Projekt | Lizenz | Was drin ist | Wie wir es nutzen |
|---|---|---|---|
| bambulab/BambuStudio | AGPL-3.0 | Slicer, Mischfarben, Düsen-Gruppierung, Drucker-Protokoll | **nur CLI aufrufen** (läuft schon headless), Quelltext lesen für Fakten |
| maziggy/bambuddy | AGPL-3.0 | kompletter lokaler „Drucker-Leitstand“, kennt H3C + AMS 3H, server-seitiges Slicen, Mischfarben-Editor, Warteschlange, Trocknen, Platte-leer-Erkennung | **nur als Funktions-Vorlage/Fakten**, kein Code |
| greghesp/ha-bambulab (pybambu) | MIT | MQTT-Modell, Hotend-Typcodes, Stage-IDs, HMS | **darf übernommen werden** (mit Herkunftsvermerk) |
| Doridian/OpenBambuAPI | GFDL-1.3 (Doku) | MQTT-Befehle (ams_control, print_speed, calibration, skip_objects, …), :6000-Tunnel, FTP, Video | Nachschlagewerk |
| eh-homelab/ScadBuddy | Apache-2.0 | OpenSCAD-Customizer, `nozzle_mapping` beim H2C | übernehmbar |
| ClusterM/open-bamboo-networking | AGPL/unklar | Protokoll-Forschung | nur lesen (wie bisher) |

**Wichtige Fakten aus Bambuddy (H3C):** AMS 3H = `ams_id` 32, Tray-ID **28 + Slot** (bestätigt unsere Messung);
„rack AMS slot k feeds hotend k“; externer Eingang `vir_slot` v speist Hotend 255−v; Tray-State 27 = Filament steht im Hotend.
Die Slicer-CLI nimmt `filament_map` nur über `--filament-map` + `--filament-map-mode Manual` ernst (Bambuddy `filament_map.py`).
Bei uns (CLI 02.09.02.65, kein solcher Schalter) wirkt nur `model_settings.config <plate> filament_map_mode = Nozzle Manual`
+ `filament_nozzle_map` (Fehler + Lösung 16.12., siehe `_work/bambu/h3c/ANLEITUNG.md` §2).

## B. Maximalbild – Stufen

### Stufe 1 „Sicher drucken“ (Fundament, zuerst)
1. **Upload :6000** statt FTPS (`printer/tunnel6000.py`), Start `brtc://emmc/…`, ams_mapping/ams_mapping2 automatisch.
2. **Vor-Druck-Prüfung** im Modul (heute `h3c.py check`): N10, MD5, Hotend-Typen, **jede Farbe → Düse geladen mit genau
   dieser Farbe**, Platte leer (Kamerabild). Start nur bei grün + Tills „ja“.
3. **Live-Status vollständig:** Hotend-Regal (9 Plätze: Typ, Farbe, Quelle, Verschleiß `wear`, Druckzeit `p_t`), AMS 3H mit
   Feuchte/Temperatur/Trockner, Phase deutsch (Stage-IDs aus pybambu), HMS deutsch, Kamera.
4. **Druck-Ende/Fehler-Meldung** an die Vitrine mit Kamerabild (P5).

### Stufe 2 „Auto-Slicen wie Bambu Studio“
5. **Slicer-Dienst** im Modul: STL/3MF/STEP rein → `.gcode.3mf` raus, mit
   - zusammengeführtem H3C-Profil (heute `hh_machine.json`), Qualitätsstufen (0,08/0,12/0,16/0,20/0,28), Material (PLA/PETG/TPU…),
     Stützen an/aus/Baum, Füllung, Wände, Rand (Brim);
   - **Auto-Orientieren + Anordnen** (`--orient`, `--arrange`), mehrere Teile/Kopien auf eine Platte (`--clone-objects`);
   - **Hotend-Typen + Düsen-Zuordnung automatisch aus dem Live-Drucker** (wichtigste Lehre vom 16.12.);
   - **Vorschau-PNG** (`--export-png`, `--camera-view`), Druckzeit, Gramm je Farbe, Kosten.
6. **Rezepte** („Pipelines“): gespeicherte Kombination Profil+Material+Platte → „mit Rezept X drucken“ in einem Schritt.
7. **Re-Slice** einer fertigen Datei mit anderen Einstellungen/Farben.

### Stufe 3 „Farbkram“
8. **Farben → AMS automatisch:** Modellfarben (bemalte 3MF, GLB-Textur über `printcolor/`) auf die geladenen Spulen abbilden
   (nächste Farbe in Lab), fehlende Farben melden („lade Grün in Düse 2“).
9. **Mischfarben** (H3C-Spezialität): Zielfarbe, die keine Spule hat → aus 2 Spulen mischen (Sublayer-Verhältnis,
   Bambu-Format `filament_mixed_*`), Vorschau der Mischfarbe, Farbtest-Streifen vorab (heute `farbtest.py`).
10. **Mischungs-Editor** im Modul (Verhältnis, Verlauf/Gradient) – Bambuddy hat das auch, Validierung nach Studio-Regeln
    (Anteile > 0, Summe 1).
11. **Spülmengen-Optimierung:** Farbreihenfolge/Flush-Matrix, Prime-Tower-Größe; bei 9 Düsen fast kein Spülen nötig →
    Zeit + Material sparen (Messung: Farbtest 23 min, Hydra 6 h, davon wie viel Wechsel? – messen).

### Stufe 4 „Leitstand“
12. **Warteschlange:** mehrere Aufträge, „Platte leer?“-Bestätigung zwischen Drucken, Zeitplan (z. B. nachts),
    Vorheizen.
13. **Steuerung:** Geschwindigkeitsstufe, Licht, Lüfter, Temperaturen (Bett/Düse/**Kammerheizung**, beim H3C nur im
    Luftklappen-Heizmodus), Achsen fahren, Objekt überspringen (`skip_objects`), Filament laden/entladen je Slot.
14. **AMS 3H Trocknen** starten/stoppen mit Presets je Material; automatisch bei hoher Feuchte.
15. **Spulen-Lager:** Rest je Spule (AMS meldet `remain_g`), Verbrauch je Druck aus `slice_info` (`used_g`), Kosten.
16. **Archiv + Statistik:** jeder Druck mit Datei, Vorschau, Kamerabild am Ende, Dauer, Gramm, Erfolg/Fehlschlag.
17. **Zeitraffer** je Schicht → Video (P11).
18. **Hotend-Pflege:** Verschleiß/Laufzeit je Düse (`wear`, `p_t`), Hinweis bei Verstopfung (HMS), Wartungszähler.

### Stufe 5 „KI obendrauf“ (das kann Bambu Studio nicht)
19. **Agent-Werkzeuge** für alles oben (status, check, slice, drucken-vorbereiten, Kamera) – Start immer mit Bestätigung.
20. **Text → Teil** (CadQuery), **Bild → Figur** (TRELLIS), **Bild → bunte Figur** mit Farbzuordnung aufs AMS.
21. **Fehlererkennung auf dem Kamerabild** (Spaghetti, Ablösen, „druckt ohne Filament“) → Pause + Meldung (Idee „Sehen“).
22. **Platte-leer-Erkennung** vor dem Start (Kamerabild gegen Referenz).

## C. Empfohlene Reihenfolge
Stufe 1 (alles aus `_work/bambu/h3c/` ins Modul, mit Tests) → Stufe 2 Punkte 5 + 6 → Stufe 3 Punkte 8 + 9 → Rest nach Lust.
Stufe 1+2 sind ca. 2 Aufträge für den Projekt-Agenten, Stufe 3 einer, Stufe 4/5 je Punkt klein.

## D. Offene Fragen an Till
- Welche Stufe zuerst nach Stufe 1? (Vorschlag: Auto-Slicen + Farben → AMS)
- Soll das Modul eine eigene Oberfläche „Drucker“ mit Live-Kamera bekommen, oder reicht Buddy + Vitrine?
- Andere Materialien als PLA geplant (PETG, TPU mit Hotend 8)?
