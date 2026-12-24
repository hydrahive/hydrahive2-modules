# Zieldokument: Tonstudio wird ein richtiges MIDI-Studio

Spec: `tonstudio/SPEC-STUDIO.md` (Teil 2, gilt vor `tonstudio/SPEC.md`). Task `ae837ea0`.
Status: **FREIGEGEBEN** durch Till (23.12.2026): alles der Reihe nach, Güte vor Tempo.

## Tills Ziel (seine Worte, sinngemäß)
Wenn ich Musik machen will, dann richtig und nicht nur durch Prompting. MIDIs hören, bearbeiten, eingeben, am besten
wie in einem guten MIDI-Studio, ich denke mal an früher. Nichts Abgespecktes, lieber ein Punkt mehr.

## Regeln
- **Ein Paket = ein PR.** Reihenfolge A → B → C, danach D, E, F, dann G bis S in dieser Folge.
- Vor jedem Paket ein kurzer Umsetzungsplan mit Aufgaben, die je in 20 Minuten fertig werden. Commit und Push nach jeder Aufgabe.
- Fertig heißt: jeder Punkt ✅ **mit Beleg** (Testname, Messwert, Screenshot, CI-Link). Klang wird gemessen, nicht behauptet.
- Bestehendes bleibt: Songs, Papierkorb, Bibliothek, Clip erzeugen. Alte Songs müssen sich öffnen lassen.
- Kein fremdes MIDI, Sample oder Musikstück ins Repo (öffentlich). Testdateien erzeugt der Test selbst.
- Bezahlte Lyria-Aufrufe nur in G und H, höchstens 10 je Paket, Kosten im Bericht. Automatische Tests rufen nie echt auf.
- Manifest-Version, Texte de/en und `frontend/help/de/tonstudio.md` gehören in jeden PR.
- Merge und Einspielen nur nach Tills OK.

## Etappe 1 – MIDI-Studio

### Paket A – Klang und Format
- **A1** SpessaSynth und FluidR3Mono liegen mit Lizenz, Version, Herkunft und SHA-256 im Modul. `vite build` des Kerns mit Modul ist grün, das Start-Bundle-Budget hält.
- **A2** Klangmotor spielt eine Note auf einer wählbaren Spur. Beleg: Test im echten Browser misst Pegel auf dem richtigen Kanalzug und Stille auf den anderen.
- **A3** Mehr als 16 Spuren: 20 Spuren mit eigenen Kanalzügen klingen getrennt. Speicherbedarf für 1, 2 und 4 Synth-Instanzen ist gemessen.
- **A4** Song-Format v2 (Spec §4) mit Prüfung und Grenzen. Schreiben und Lesen ergibt denselben Inhalt.
- **A5** v1-Songs öffnen sich, werden beim ersten Speichern angehoben, der v1-Stand bleibt als Version. Unbekannte Formate werden weiter abgelehnt.
- **A6** Versionen werden nach der Regel in §4 ausgedünnt. Benannte Stände verschwinden nie (Test).
- **A7** Offline-Render derselben Noten ergibt die gleiche Musik wie die Wiedergabe (Tonhöhen, Einsätze, Pegel verglichen).
- **A8** Eigene SF2/SF3-Klänge je Projekt hochladen, prüfen und einer Spur zuweisen. Kaputte Dateien werden abgelehnt.

### Paket B – MIDI-Dateien und Transport
- **B1** Typ 0, Typ 1 und `.kar` importieren: Noten, Instrumentwechsel, Regler, Tonhöhenrad, Tempo- und Taktwechsel, Marken, Namen. Import-Bericht nennt Ausgelassenes.
- **B2** Import → Export → Import ergibt dieselben Noten, Längen, Anschläge, Tempi und Regler (Test mit erzeugten Dateien, auch andere Auflösung als 480).
- **B3** Kaputte, leere und zu große Dateien geben eine verständliche Meldung. Es entsteht kein halber Song.
- **B4** Transport vollständig nach §6.2 (Aufnahme folgt in F), Loop ohne hörbare Lücke (Abweichung am Loop-Punkt gemessen).
- **B5** Stumm, Solo, Instrument und Lautstärke wirken während der Wiedergabe. Nach Stop hängt keine Note.
- **B6** Erzeugte Datei mit 15.000 Noten auf 16 Spuren: Import unter 3 s, Wiedergabe ohne Aussetzer.
- **B7** Tills MIDI „1941“ lokal geöffnet und abgespielt (Datei bleibt außerhalb des Repos). Beleg: Screenshot mit Spuren und Instrumenten.
- **B8** Ein Urheberhinweis in der Datei wird beim Import angezeigt und im Song und Export mitgeführt (Test).

### Paket C – Arrange-Fenster
- **C1** Spuren: anlegen, umbenennen, färben, sortieren, gruppieren, duplizieren, einfrieren, löschen.
- **C2** Blöcke: alle Werkzeuge aus §6.3, mit Raster, Mehrfachauswahl, Zwischenablage und Zoom.
- **C3** Geister-Kopie: Änderung wirkt in allen Blöcken, „Lösen“ trennt sauber (Test).
- **C4** Songablauf: Abschnitt verschieben, verdoppeln, löschen. Alle Spuren, Akkorde und Tempi wandern mit (Test).
- **C5** Akkord-Spur mit Eingabe und Erkennung. Tempospur mit Sprung und Rampe, Taktspur mit Wechseln.
- **C6** Rückgängig und Wiederholen über mindestens 200 Schritte für alles, was den Song ändert.
- **C7** Automatisches Speichern, Notfall-Stand im Browser, 409 ohne Datenverlust. Beleg: Test mit zwei Fenstern.
- **C8** Bei 15.000 Noten bleibt Scrollen und Zoomen flüssig: mittlere Bildzeit unter 20 ms, gemessen.
- **C9** Oberfläche nach §5: Umschalter Studio/Bibliothek, Inspektor, unteres Feld. Unter 900 px Breite bleibt Anhören möglich, die Editoren zeigen den Hinweis.

### Paket D – Pianorolle
- **D1** Alle Zeichen- und Auswahl-Werkzeuge aus §6.4, mit Vorhören und Tastenkürzeln.
- **D2** Leisten für Anschlag, Regler und Tonhöhenrad, auch als Linie und Kurve.
- **D3** Quantisieren mit Stärke, Triolen, punktiert, Swing, Groove-Übernahme und Vermenschlichen. Reine Funktionen mit Tests, Grenzfälle am Pattern-Rand.
- **D4** Transponieren, Umkehren, Spiegeln, Legato, Längen angleichen, Doppelte entfernen.
- **D5** Tonleiter-Hilfe, Hintergrund-Spuren, Akkord-Werkzeug, Arpeggiator, Schritt-Eingabe.

### Paket E – Beatcomputer
- **E1** Raster mit 8 bis 64 Schritten, Triolen, ungeraden Takten. Änderungen sind sofort hörbar.
- **E2** Je Schritt Anschlag, Wahrscheinlichkeit, Verschiebung, Wirbel. Akzent, Swing, Stumm und Solo je Zeile.
- **E3** Pattern A–H, Kopieren, Variieren, Füller, Verketten in den Songablauf, Live-Umschalten am Taktende.
- **E4** Pianorolle und Beatcomputer zeigen dasselbe Pattern, ohne dass beim Wechsel etwas verloren geht (Test).
- **E5** Eigene Samples je Pad mit den Einstellungen aus §6.5. Sie klingen auch im Render und nach dem Neuladen.
- **E6** Mindestens 12 selbst gebaute Start-Beats aus verschiedenen Stilen.
- **E7** Wahrscheinlichkeiten ergeben bei Export und Render mit festem Startwert immer dasselbe (Test).

### Paket F – Einspielen
- **F1** Einspielen mit PC-Tastatur und Bildschirm-Klaviatur, mit Klick, Vorzähler und Loop-Aufnahme in beiden Arten.
- **F2** MIDI-Gerät: Auswahl, Kanal-Filter, Regler lernen, An- und Abstecken im Betrieb. Beleg mit nachgebildetem Gerät.
- **F3** Aufgenommene Noten liegen dort, wo sie gespielt wurden: Abweichung gemessen, Ausgleich einstellbar.
- **F4** Einstieg/Ausstieg an festen Stellen, Quantisieren beim Einspielen, nachträgliches Übernehmen.
- **F5** MIDI-Ausgang mit Clock.
- **F6** Ohne Web MIDI (Safari, kein HTTPS, abgelehnt) steht der Grund da, alles andere läuft.
- **F7** Probe an Tills echtem Keyboard. **Nur Till, offen bis das Gerät bereit ist. Hält den Merge nicht auf, gehört in keinen Agenten-Auftrag.**

## Etappe 2 – Produzieren

### Paket G – Lyria 4
- **G1** Adapter kennt `google/lyria-4` mit Audio-Vorlage. Preise kommen live von OpenRouter, der veraltete Hinweis „meldet 0“ ist weg.
- **G2** Bereich und Spuren wählen, rendern, Vorlage als Clip. Längen- und Gesangsregeln werden **vor** dem Absenden geprüft.
- **G3** Auftrag nach §6.7 mit sichtbarem, änderbarem Prompt und Kosten vorher. 1 bis 4 Fassungen im Hintergrund, Seite darf geschlossen werden. Doppelklick bestellt nicht doppelt.
- **G4** Ergebnis als Audiospur, Versatz gemessen und ausgeglichen: Rest unter 15 ms bei einem Testpaar mit bekanntem Versatz.
- **G5** `RECITATION`, `prohibited_content`, leere Antwort, Zeitüberschreitung und fehlendes Guthaben haben eigene Meldungen. Kein Neuversuch bei Ablehnung.
- **G6** Echter Durchlauf: selbst gebauter Song, instrumental und mit deutschem Gesang. Messwerte und Hörproben für Till.

### Paket H – Liedtext, Vergleichen, Nachbearbeiten
- **H1** Liedtext-Editor mit Marken, Verbindung zu den Abschnitten und Silbenzahl. Jeder Clip kennt seine Textversion.
- **H2** Vergleich von Vorlage und Fassungen an derselben Stelle bei gleicher Lautheit, dazu die beiden Messwerte mit Erklärung.
- **H3** Bei Instrumentalen: Instrument entfernen, hinzufügen, tauschen, herauslösen, Abschnitt neu, verlängern. Jede Änderung ist eine neue Fassung.
- **H4** Probe: mehrstufiges Bearbeiten von Songs mit Gesang über OpenRouter. Ergebnis steht in der Spec. Geht es nicht, sagt die Oberfläche das.
- **H5** Till hat gehört und gesagt, ob es taugt. **Nur Till.**

### Paket T – Launchpad (Wunsch Till, 23.12.2026, vorgezogen nach dem ersten Stück von G)
Wie bei Ableton, als reine Oberfläche ohne Hardware. Spalten sind MIDI-Spuren, Zeilen die Pattern-Plätze A bis H.
- **T1** Pad startet seinen Clip am nächsten Taktende, aus dem Stillstand sofort. Stopp je Spur und für alle macht wirklich still, statt zu den Blöcken im Song zurückzukehren (Test mit Noten).
- **T2** „Nur Pads“ (Voreinstellung): Spuren ohne gestarteten Pad schweigen, auch Audiospuren und eingefrorene. Ausgeschaltet läuft der Song auf ihnen weiter. Der Song, sein Verlauf und das Speichern merken vom Spielen nichts (Test).
- **T3** Eine Zeile startet als Szene, alle Spuren im selben Takt. Spuren mit leerem Platz schweigen dann.
- **T4** Das Spielen endet nicht von selbst: Nach 10 Minuten klingt alles noch im Takt, ohne Lücke und ohne doppelte Note (Test mit nachgebildeter Uhr).
- **T5** Reiter „Launchpad“ im unteren Feld, auch groß: Pads leuchten in der Spurfarbe und zeigen leer, gefüllt, wartet und spielt, nicht nur über die Farbe. Mit Maus, Finger und Tastatur bedienbar, auch bei 20 Spuren.
- **T6** „Aus dem Song füllen“: Jeder Abschnitt wird eine Zeile, ohne Abschnitte je 8 Takte. Belegte Plätze bleiben. Ein Schritt im Verlauf, Blöcke im Song ändern sich nicht (Test).
- **T7** Tasten der PC-Tastatur starten Pads, ohne der Klaviatur und den anderen Kürzeln in die Quere zu kommen.
- **T8** Das Gespielte lässt sich als Blöcke in den Song aufnehmen: Umschaltstellen auf den Tick genau, ein Schritt im Verlauf (Test).

Ergänzt am 24.12.2026 nach Tills Frage, ob das wirklich dasselbe ist wie ein Novation Launchpad (Handbuch Launchpad X v2 gelesen):
- **T9** Aussehen und Verhalten wie das Original: schwarzes quadratisches Gerät mit 8×8 Pads, Funktionsknöpfe oben, Szenen-Start rechts. Wartet blinkt grün, spielt pulsiert grün. Ein leeres Pad stoppt die Spur am Taktende.
- **T10** Note: Die 64 Pads spielen die gewählte Spur, bei Schlagzeug als Drum-Feld, sonst in der Tonleiter oder chromatisch, mit Oktave hoch und runter. Einspielen geht wie mit der Klaviatur.
- **T11** Mixer: Lautstärke, Panorama, Stumm und Solo der gezeigten Spuren auf den Pads.
- **T12** Aufnehmen direkt in ein leeres Pad.
- **T13** Audio-Loops und eigene Samples auf den Pads, im Takt des Songs.
- **T14** Lichteffekte beim Spielen. Umfang und Reihenfolge nach Tills Antwort.

## Etappe 3 – Mischen

### Paket J – Mischpult
- **J1** Kanalzüge, Gruppen, Summe, Pegel, Stumm, Solo.
- **J2** Alle Effekte aus §6.8 mit Voreinstellungen. Je Effekt ein Messtest (z. B. EQ-Band hebt die richtige Frequenz).
- **J3** Seitenkette, Limiter, Lautheits-Anzeige. LUFS stimmt mit ffmpeg `ebur128` auf 0,5 LU überein.
- **J4** Automations-Kurven, auch im Render und beim Umbau des Songablaufs. Mix-Stände speichern und vergleichen.

### Paket K – Audiospuren, Mixdown, Export
- **K1** Audio-Clips nach §6.9 mit Wellenform und Tempo-Anpassung ohne Tonhöhenänderung.
- **K2** Mikrofon-Aufnahme auf eine Spur. Solche Spuren lassen sich nicht als Lyria-Vorlage wählen (Test).
- **K3** Mixdown als WAV, FLAC und MP3, auch bei Songs über 64 MB. Er entspricht der Vorschau (Pegel und Lautheit verglichen), nichts übersteuert.
- **K4** Export-Paket nach `SPEC.md` §5.3 mit Einzelspuren, MIDI, Liedtext und Marken. Die Summe der Einzelspuren ohne Summen-Effekte ergibt den Mix.

## Etappe 4 – Profi-Editoren

### Paket L – Liste und Logical
- **L1** Listen-Editor für alle Ereignisse, filterbar, direkt änderbar.
- **L2** Logical-Editor mit Vorschau, Speichern eigener Regeln und mindestens 8 mitgelieferten.

### Paket N – Noten
- **N1** Notenansicht je Spur und als Partitur, mit den Angaben aus §6.10. Sie läuft bei der Wiedergabe mit.
- **N2** Notenwerte glätten ändert nur die Anzeige, nie die Noten (Test).
- **N3** Noten setzen, verschieben, löschen und ändern. Pianorolle und Noten bleiben gleich.
- **N4** MusicXML importieren und exportieren, Druck/PDF. Export öffnet sich in MuseScore.
- **N5** MusicXML mit externen Verweisen oder übergroßem Archiv wird abgelehnt (Test).

## Etappe 5 – Agenten

### Paket R – Werkzeuge und Vorschläge
- **R1** Lese-Werkzeuge nur im Projekt des Laufs. Texte aus MIDI-Dateien sind als Fremddaten gekennzeichnet.
- **R2** Vorschläge für Beat, Bass, Melodie, Begleitung, Ablauf, Text und Mix: blass im Song, anhörbar, übernehmen oder verwerfen.
- **R3** Produzieren durch Agenten nur mit Bestätigung und Kostenangabe.
- **R4** Server-Render mit Node und derselben Klang-Bibliothek, verglichen mit dem Browser.
- **R5** „Mach mir eine Basslinie zu dem Beat“ im Chat führt zu einem brauchbaren Vorschlag. Till hat ihn gehört.

## Etappe 6 – Anbindungen und Extras

### Paket S – Storyteller, Video, Trennen, Vorlagen
- **S1** Storyteller-Liedtexte lesen, Änderungen als Vorschlag zurück.
- **S2** Export-Paket im Video-Editor als Spuren mit Marken.
- **S3** Audio in Gesang, Schlagzeug, Bass und Rest trennen. Zeit und Speicher auf der RTX 5060 Ti sind vorher gemessen.
- **S4** Einstimmige Aufnahme oder Clip in Noten umwandeln.
- **S5** Audiodatei als beschriebene Referenz (`SPEC.md` §5.5).
- **S6** Mindestens 6 Song-Vorlagen und ein selbst gebauter Beispielsong.
- **S7** Handbuch mit einem Rundgang „In 10 Minuten zum ersten Song“.
