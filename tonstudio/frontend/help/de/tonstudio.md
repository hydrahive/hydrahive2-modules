# Tonstudio – MIDI-Dateien abspielen, Musik-Clips mit KI erzeugen

Im Tonstudio öffnest du MIDI-Dateien, hörst sie mit eingebauten Klängen an und stellst jede Spur ein. Außerdem lässt du
kurze Musikstücke von einer KI erzeugen, lädst eigene Audiodateien hoch und sammelst alles in einer Bibliothek. Alles
gehört zu einem Projekt.

## So startest du

1. Ein Admin installiert das Modul unter **Module** mit **Installieren**.
2. Öffne das **Tonstudio** in der Navigation (Gruppe **Arbeiten**, auf der Startseite im Bereich **Medienstudio**).
3. Oben links schaltest du zwischen **Studio** und **Bibliothek** um. Die Seite merkt sich, wo du zuletzt warst.
4. Wähle unter **Projekt** dein Projekt. Hast du noch keins, lege zuerst unter **Projekte** eines an.
5. **Musik anhören:** Klicke im **Studio** auf **MIDI öffnen**, wähle eine Datei und dann **Abspielen**.
6. **Musik erzeugen:** Schreib in der **Bibliothek** rechts unter **Clip erzeugen** einen Stil oder eine Beschreibung
   und klicke auf **Erzeugen**. Ist der Clip fertig, steht dort „Fertig: …“ und er erscheint in der Mitte.
   Dafür braucht HydraHive einen OpenRouter-Schlüssel. Ohne ihn meldet das Tonstudio „Kein OpenRouter-Schlüssel
   eingerichtet (Einstellungen → KI-Modelle).“ Das Studio läuft auch ohne Schlüssel.

## Das Studio

### MIDI öffnen und sichern
- **MIDI öffnen** liest eine Datei mit der Endung .mid, .midi oder .kar. Du kannst sie auch einfach in das Fenster
  ziehen. Daraus entsteht ein neuer Song, die Originaldatei wird im Projekt abgelegt.
- Danach zeigt ein Bericht, wie viele Spuren und Noten übernommen wurden, was nicht übernommen oder angepasst wurde und
  ob in der Datei ein Urheberhinweis steht. Der Hinweis bleibt am Song und steht auch in jeder gesicherten MIDI-Datei.
- Grenzen: 10 MB je Datei, 64 Spuren, 100.000 Noten. Ist eine Datei kaputt, leer oder zu groß, sagt eine Meldung warum.
  Es entsteht dann kein Song.
- **MIDI sichern** oben rechts lädt den ganzen Song als MIDI-Datei herunter, der gleiche Knopf in einer Spur nur diese
  Spur. Lautstärke, Panorama, Stumm und Solo stehen nicht in der Datei. Eigene Klangbänke auch nicht: Andere Programme
  spielen dann ihren eigenen Klang.

### Song wählen und speichern
- Unter **Song** wechselst du zu einem anderen Song des Projekts, unter **Titel** benennst du ihn um.
- Gespeichert wird von selbst, etwa zwei Sekunden nach der letzten Änderung. Daneben steht der Stand, zum Beispiel
  „Gespeichert“ oder „Noch nicht gespeichert“.
- Wurde der Song woanders geändert, etwa in einem zweiten Fenster, fragt das Studio, welcher Stand gelten soll. Du
  kannst deinen Stand als neuen Song speichern.
- Solange etwas nicht gespeichert ist, liegt der Song zusätzlich in deinem Browser. Nach einem Absturz oder ohne
  Verbindung fragt das Studio beim nächsten Öffnen des Songs, ob du diesen Stand **Übernehmen** oder **Verwerfen und
  löschen** möchtest. Das klappt nur im selben Browser und mit demselben Benutzer. Nach 30 Tagen wird er gelöscht.
- **Angaben zum Stück** klappt Tempo, Takt, Tonart, Länge, Abschnitte und Dateinamen auf, soweit bekannt.

### Abspielen
- **Abspielen** startet, **Stopp** hält an der Stelle an. Beim ersten Start lädt der Browser die Klänge, das kann einen
  Moment dauern. Danach liegen sie im Browser-Speicher.
- Die Pfeile springen an den Anfang, einen Takt zurück oder vor. Hat der Song Abschnitte, gibt es zusätzlich Doppelpfeile
  für **Ein Abschnitt zurück** und **Ein Abschnitt vor**. Abschnitte entstehen aus den Marken der MIDI-Datei.
- Daneben stehen Takt.Schlag.Tick, Zeit, Tempo und Taktart der aktuellen Stelle.
- **Loop** wiederholt den ganzen Song, ein zweiter Klick schaltet das aus. Einen kürzeren Bereich ziehst du im Taktlineal.
- **Klick** schaltet das Metronom ein, der Regler daneben stellt die Lautstärke von Klick und Vorzähler. Der
  **Vorzähler** zählt vor dem Start einen oder zwei Takte vor, auch wenn der Klick aus ist.
- **Tempo tippen:** Klicke im Takt auf den Knopf oder drücke im Takt die Taste T. Ab dem dritten Schlag gilt das Mittel
  aus höchstens acht Schlägen. Nach mehr als zwei Sekunden Pause beginnt das Zählen neu. Hat der Song mehrere Tempi,
  ändert sich nur das an der aktuellen Stelle, bis zum nächsten Tempowechsel. Getippt wird in der Zählzeit des Takts,
  bei 6/8 also in Achteln.
- **Panik** schaltet alle Töne sofort aus.
- Wechselst du in die Bibliothek oder auf eine andere Seite, stoppt die Wiedergabe.

### Spuren und Klänge
- **M** schaltet eine Spur stumm. **S** (Solo) lässt nur die Spuren mit Solo klingen, die anderen zeigen „still (Solo)“.
- Die zwei Regler stellen Lautstärke und Panorama (links/rechts). Ein Doppelklick setzt sie zurück.
- Ein Klick auf den Klangnamen öffnet die Auswahl: Instrumente nach Familien und Schlagzeug-Kits, mit Suche.
- Wechselt die Spur mitten im Stück das Instrument, fragt das Studio, ob dein Klang für die ganze Spur gelten soll oder
  nur am Anfang bis zum ersten Wechsel.
- Mit dem Lautsprecher neben einem Klang hörst du ihn vor, ohne ihn zu übernehmen.
- Der schmale grüne Balken links zeigt beim Abspielen, wie laut die Spur gerade ist.
- Alles wirkt auch während der Wiedergabe.

### Eigene Klangbänke
- In der Klang-Auswahl lädst du mit **Klangbank hochladen** eine SF2- oder SF3-Datei bis 60 MB hoch. Sie gehört zum
  Projekt und steht dann unter **Klangbank** neben **Mitgeliefert**.
- **Klangbank löschen** geht nur, wenn kein Song sie mehr benutzt, auch keiner im Papierkorb.
- Steht bei einer Spur „Klangbank fehlt“, wähle einen anderen Klang oder lade die Klangbank neu hoch und weise sie zu.

### Zeitachse
- Rechts neben den Spuren siehst du Takte, Abschnitte und Blöcke mit ihren Noten. In schmalen Fenstern steht sie darunter.
- Im Taktlineal springt ein Klick an die Stelle, Ziehen setzt den Loop-Bereich. Beides rastet ein, mit gedrückter
  Alt-Taste nicht.
- **−** und **+** ändern die Vergrößerung, auch mit Strg und Mausrad. **Alles zeigen** zeigt den ganzen Song.
- **Mitlaufen** folgt beim Abspielen der Songstelle. Rollst du selbst, hält es an, ein Klick darauf läuft wieder mit.

### Tasten

| Taste | Wirkung |
|---|---|
| Leertaste | Abspielen und Stopp |
| T | Tempo tippen |
| Pfeiltasten im Taktlineal | eine Rasterlinie weiter oder zurück, mit Umschalt einen Takt |
| Bild auf / Bild ab im Taktlineal | einen Takt vor oder zurück |
| Pos1 / Ende im Taktlineal | an den Anfang oder das Ende |
| Entf im Taktlineal | Loop-Bereich entfernen |
| + / − / 0 in der Zeitachse | vergrößern, verkleinern, alles zeigen |
| Pfeiltasten in der Klang-Auswahl | zum nächsten oder vorigen Klang |
| V in der Klang-Auswahl | den Klang mit dem Fokus vorhören |
| 0 oder Entf auf einem Regler der Spur | zurück auf 0 dB oder Mitte |

Leertaste und T wirken nicht, solange du in ein Feld schreibst oder ein Dialog offen ist. Liegt der Fokus auf einem
Knopf, drückt die Leertaste diesen Knopf. Ins Taktlineal kommst du mit der Tabulator-Taste.

### Was noch nicht geht
Noten eingeben oder ändern, Blöcke verschieben, Spuren anlegen oder löschen, aufnehmen, Effekte und das Sichern als
Audiodatei gibt es noch nicht. Ein leer angelegter Song bleibt deshalb vorerst leer.

## Die Bibliothek

Die Ansicht hat drei Spalten: links **Projekt** und **Songs**, in der Mitte die **Bibliothek**, rechts
**Clip erzeugen**.

### Songs
- Gib einen Namen in das Feld „Titel des Songs“ ein und klicke auf **Neuer Song**.
- In der Liste steht zu jedem Song das Tempo (BPM), die Zahl der Spuren und, falls gesetzt, die Tonart.
  Neue Songs haben immer ein Tempo: 120 BPM.
- Ältere Songs bleiben erhalten. War dort kein Tempo gesetzt, steht auch keins in der Liste. Erst beim nächsten
  Speichern, zum Beispiel beim Umbenennen, bekommen sie 120 BPM.
- Mit dem Stift (**Umbenennen**) gibst du einem Song einen neuen Titel.
- Mit dem Mülleimer (**In den Papierkorb**) legst du einen Song nach einer Rückfrage in den Papierkorb.
  Gibt es dort Songs, erscheint unter der Liste „Papierkorb (Anzahl)“. Ein Klick klappt ihn auf, mit
  **Wiederherstellen** holst du einen Song zurück.
- Abspielen und einstellen kannst du Songs im **Studio**.

### Clips
- Hier liegen alle Audiodateien des Projekts als kleine Kacheln, gegliedert nach Herkunft:
  - **Tonstudio-Clips**: was du im Tonstudio erzeugt oder hochgeladen hast.
  - **Atelier**: Ton aus dem Atelier.
  - **Von Agenten erzeugt**: Musik, die Agenten im Projekt erzeugt haben.
  - **Medien (Musicplayer)**: Musik aus dem Medienordner des Projekts.
- Ein kleines Zeichen vor dem Namen zeigt die Herkunft: ✨ **Erzeugt**, ⬆️ **Hochgeladen**,
  📁 **Aus dem Projekt**.
- Jede Kachel zeigt Name, Länge, Modell und Datum. Erzeugte Clips heißen nach der ersten Zeile deiner
  Beschreibung bzw. deines Stils. Dateien ohne bekannten Namen erscheinen kursiv als „Song vom …“ mit Datum und Uhrzeit.
- Mit ▶ (**Abspielen**) hörst du einen Clip, mit ❚❚ (**Pause**) hältst du an. Es spielt immer nur ein Clip.
  Ein Klick in den schmalen Balken unter dem Namen springt an diese Stelle.
- Oben suchst du mit „Suchen (Name, Prompt, Modell)“ und sortierst nach **Neueste zuerst**, **Name A–Z**
  oder **Längste zuerst**.
- **Hochladen** fügt eine eigene Audiodatei hinzu. Erlaubt sind MP3, WAV, FLAC, OGG, M4A, AAC und Opus bis
  100 MB je Datei.
- Fährst du mit der Maus über eine Kachel, erscheinen der Stift und der Mülleimer. Der Stift gibt der Datei einen
  eigenen Anzeigenamen. Lässt du das Feld leer, gilt wieder der ursprüngliche Name. Die Datei selbst bleibt dabei
  unverändert.
- Der Mülleimer (**Clip löschen**) entfernt nach einer Rückfrage einen Tonstudio-Clip. Bei Dateien aus Atelier,
  Agenten-Ordner oder Medien gibt es keinen Mülleimer. Sie bleiben immer unberührt.
- Liegt dieselbe Datei mehrfach im Projekt, zeigt die Bibliothek sie nur einmal, mit dem Hinweis
  „+1 Kopie“ bzw. „+… Kopien“.

### Clip erzeugen
- Oben wählst du das Musik-Modell. In der Liste stehen die Musik-Modelle, die OpenRouter gerade anbietet,
  zum Beispiel Lyria von Google. Laut Modul-Angaben liefert die Pro-Variante ganze Stücke von etwa 2:30 bis
  3:00 Minuten, die Clip-Variante immer etwa 30 Sekunden.
- Unter dem Modell steht, was es kann, zum Beispiel „eigener Liedtext“ oder „Bild-Referenz“, und ein Hinweis zu
  den Kosten. Eine Bild- oder Audio-Referenz kannst du im Tonstudio selbst nicht mitgeben.
- Fülle aus, was du möchtest: Stil (zum Beispiel Epic Orchestral, Folk Rock), Beschreibung (Stimmung,
  Instrumente, Aufbau), BPM, Tonart und Länge in Sekunden.
- **Instrumental (ohne Gesang)** bestellt Musik ohne Stimme. Ist das Häkchen aus und kann das Modell eigenen
  Text singen, erscheint ein Feld „Liedtext (optional)“.
- **Erzeugen** startet den Auftrag. Der Knopf bleibt grau, solange weder Stil noch Beschreibung noch Liedtext
  eingetragen ist. Während der Arbeit steht dort **Wird erzeugt…**.

## Gut zu wissen

- Rechte: Nach der Installation dürfen nur Admins das Tonstudio nutzen. Ein Admin kann das Recht
  „Tonstudio nutzen“ unter **Freigaben** an andere vergeben. Auf Songs und Dateien eines Projekts haben nur dessen
  Mitglieder Zugriff.
- Datenschutz: Zum Erzeugen gehen Stil, Beschreibung, Tempo, Tonart, Länge und Liedtext an OpenRouter und von dort
  an den Anbieter des Modells. MIDI-Dateien, Klangbänke und hochgeladene Dateien bleiben im Projekt, abgespielt wird
  im Browser.
- Kosten: Das Tonstudio zeigt „Kosten unbekannt – OpenRouter meldet 0“. Was ein Clip kostet, siehst du bei
  OpenRouter selbst.
- Wünsche, keine Garantie: BPM, Tonart und Länge gehen nur als Wunsch an das Modell. Ob es sie genau trifft,
  ist nicht sicher. Das steht auch im Formular.
- Kommt vom Modell ohne erkennbaren Grund kein Ton zurück, fragt das Tonstudio einmal von selbst neu an. Klappt
  es dann noch nicht, steht dort „Keine Audio-Daten erhalten – bitte noch einmal versuchen.“
- Ein Clip wird nur gespeichert, wenn er wirklich lesbares Audio enthält. Das gilt auch für Uploads, sonst kommt
  „Upload abgelehnt: Die Datei enthält kein lesbares Audio“.
- Songs im Papierkorb lassen sich wiederherstellen. Ein gelöschter Clip ist dagegen weg.
- „Der Song wurde inzwischen woanders geändert … Bitte neu laden.“ in der Bibliothek heißt: Jemand hat den Song
  gleichzeitig geändert. Lade die Seite neu und versuche es dann noch einmal.
- Kein Ton im Studio? Der Browser erlaubt Klang nur über HTTPS. Fehlt das, sagt es die Meldung beim Abspielen.
- Nicht verwechseln: Neben der Ansicht **Studio** hier gibt es ein eigenes Modul **Studio**. Es beschreibt sich selbst
  als Nachfolger: Es „löst Atelier, Video-Editor und Tonstudio ab“. Clips aus dem Tonstudio erscheinen dort automatisch
  in der Bibliothek und lassen sich in Filme einbauen.

*Stand: Tonstudio 0.5.0, 23.12.2026*
