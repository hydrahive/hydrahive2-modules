# Tonstudio – Spec Teil 2: das MIDI-Studio

Status: **FREIGEGEBEN** durch Till (23.12.2026). Reihenfolge: alle Pakete der Reihe nach, kein Termin. Task `ae837ea0`.
Grundlage bleibt `SPEC.md` (Teil 1). **Wo sich beide widersprechen, gilt dieses Dokument.**
Abnahme-Punkte: `ziele/tonstudio-studio.md`.

---

## 1. Was und warum

Till, 22./23.12.: Musik machen, „aber dann richtig und nicht nur durch Prompting“. Vorbild ist das klassische
MIDI-Studio (Cubase auf dem Atari ST): Arrange-Fenster in der Mitte, Editoren drumherum. MIDI hören, bearbeiten,
eingeben, Beats bauen, den Songablauf planen. Danach baut ein Musikmodell den Song **um diese Vorlage herum**.
Vorgabe Till: „nichts Abgespecktes, lieber ein Punkt mehr“. Die Noten-Ansicht gehört in den Plan, muss aber nicht zuerst kommen.

Damit fällt aus Teil 1 weg: §1 „Kein Einspielen per MIDI, keine virtuellen Instrumente“ und der erste Punkt in §9.

**Leitsatz:** Der Mensch komponiert, die KI produziert. Die eigene Vorlage bleibt immer erhalten und bearbeitbar.

## 2. Was geprüft ist

Alles am 22./23.12.2026 selbst gemessen, je **ein** Lauf, wenn nichts anderes dabeisteht.

| Annahme | Ergebnis |
|---|---|
| Lyria 4 über OpenRouter nimmt Audio an | ja: `google/lyria-4`, `input_audio` (MP3, base64), 0,10 USD je Anfrage, ca. 22 s |
| Es hält sich an die Vorlage | Rockband: Akkord-Ähnlichkeit 0,92 (Zufall 0,52). Mit Gesang freier: 0,73 (Zufall 0,57) |
| Einzelspur-Änderung über OpenRouter | ja: Ergebnis erneut geschickt, „Schlagzeug entfernen“: Höhen über 7 kHz −42,9 dB, Mitten +0,6 dB |
| Nachbearbeiten (25.12.2026, eine Rock-Fassung, meist je ein Lauf) | Entfernen: Höhen über 7 kHz −20 dB, Akkorde 0,96. Hinzufügen und Tauschen: Akkorde 0,98. Verlängern um 20 s: 92,0 statt 96,4 s, Schluss klingt aus. Versatz je Schritt 47 ms |
| Abschnitt neu | zwei Wortlaute: davor und danach unverändert (Akkorde 1,00), der Abschnitt selbst nur wenig anders (Klangfarbe 2 statt 0,8 dB) |
| Ein Instrument herauslösen | viermal von vier `RECITATION` (Bass zweimal, Schlagzeug, Bass mit anderem Wortlaut), kein Audio |
| Song mit Gesang erneut schicken | ein Lauf, HTTP 403 `PROHIBITED_CONTENT`, kein Audio. Mehrstufig mit Gesprächsverlauf ist nicht erprobt |
| Bekannte Stücke | „March from 1941“ zweimal abgelehnt, `native_finish_reason: RECITATION`, kein Audio |
| Klang im Browser | SpessaSynth 4.4.13 + FluidR3Mono (23,6 MB) rendert in Chromium mit nachgestellter CSP und Permissions-Policy des Kerns |
| Tempo beim Rendern | 74 s Musik in 0,7 s; 4:23 mit 15 Stimmen + Schlagzeug in 3,7 s |
| Jede Spur einzeln abgreifbar | ja, Kanal-Ausgänge 0, 1, 2 und 9 getrennt gemessen, unbenutzter Kanal still |
| Mehr als 16 Spuren | 20 Spuren über zwei MIDI-Ports klingen alle (am Summen-Ausgang) |

**Nicht geprüft** (steht als Probe im jeweiligen Paket): Einspiel-Verzögerung mit echtem Keyboard, Einzelausgänge
jenseits von 16 Kanälen, Safari/iPad, Bearbeiten von Songs **mit Gesang** über einen Gesprächsverlauf statt erneutem Senden,
Rendern auf dem Server mit Node.

Vorgaben von Google für Lyria 4 (Doku „Generate and edit music with Lyria“): genau eine WAV/MP3 je Anfrage, 3 bis
307 s, **rein instrumental** (auch kein Summen), Ergebnis etwa 45 s bis 5 min. Songs mit Gesang dürfen nicht erneut
hochgeladen werden. Jede Ausgabe trägt ein SynthID-Wasserzeichen.

## 3. Entscheidungen

| # | Entscheidung | Begründung |
|---|---|---|
| S1 | **Noten sind die Wahrheit, Audio ist ein Ergebnis.** Produzierte Fassungen liegen als Audiospur neben den MIDI-Spuren. | Man kann jederzeit an den Noten weiterarbeiten und neu produzieren. |
| S2 | **Klang im Browser** mit SpessaSynth (Apache-2.0), eigener Ablaufplaner auf der Audio-Uhr | Bearbeiten während der Wiedergabe, Loop und Einspielen brauchen direkte Kontrolle. Der fertige Sequencer der Bibliothek ist auf das Abspielen ganzer MIDI-Dateien ausgelegt. |
| S3 | Bibliothek und Klänge liegen **im Modul** (`frontend/vendor/spessasynth/`, `backend/assets/`), mit Lizenz und Herkunft, Muster `bild3d/vendor` | Kein Kern-PR nötig, Modul- und Kernstand können nicht auseinanderlaufen. Läuft auch auf dem Mac und ohne Internet. |
| S4 | Standard-Klänge: **FluidR3Mono GM** (MIT, 23,6 MB). Eigene SF2/SF3 je Projekt ladbar. | Klein genug fürs Netz. Der Browser speichert die Datei nach dem ersten Laden. |
| S5 | **Song-Format v2** (§4). v1 wird gelesen und beim ersten Speichern angehoben. | Ein altes Modul würde Noten sonst beim Speichern still wegwerfen. So lehnt es den Song ab. |
| S6 | Zeit bei MIDI in **Ticks** (480 je Viertel), Audio-Clips weiter in Sekunden (E3 aus Teil 1) | Noten folgen dem Tempo, Tonaufnahmen nicht. |
| S7 | **Patterns und Blöcke:** Ein Block zeigt auf ein Pattern. Mehrere Blöcke dürfen dasselbe benutzen. | „Geister-Kopien“: einmal ändern, überall geändert. Beatcomputer und Pianorolle teilen sich die Daten. |
| S8 | **Lyria 4 ist der Standard-Motor**, die Anbieter bleiben austauschbar (§5.6 Teil 1). Lokale Modelle sind Plan B. | Till, 22.12.: „lokal bin ich nicht begeistert von“. |
| S9 | Bearbeitet wird **sofort lokal**, gespeichert automatisch. Rückgängig für alles. | Musikmachen darf nie auf den Server warten. |
| S10 | Editoren zeichnen auf **Canvas**, die Logik (Raster, Quantisieren, Zeitumrechnung) ist reiner, getesteter Code | Tausende Noten als HTML-Elemente werden zu langsam. |

## 4. Song-Format v2

Neu gegenüber v1. Alle übrigen Felder bleiben, wie sie sind.

```jsonc
{
  "format": "hydrahive.song", "format_version": 2, "ppq": 480,
  "tempo_map":     [ { "tick": 0, "bpm": 104.0 }, { "tick": 15360, "bpm": 104.0, "ramp": true }, { "tick": 19200, "bpm": 88.0 } ],
  "signature_map": [ { "tick": 0, "num": 4, "den": 4 } ],
  "chords":        [ { "tick": 0, "name": "Em" } ],
  "sections":      [ { "id": "s1", "name": "Refrain", "kind": "chorus", "tick_start": 15360, "tick_end": 30720, "lyrics_section": "Chorus" } ],
  "patterns": {
    "p1": { "name": "Beat A", "kind": "drums", "length": 1920, "grid": { "steps": 16, "swing": 0.0 },
            "notes": [ [0, 120, 36, 110] ],               // [Tick, Dauer, Tonhöhe, Anschlag]
            "events": [ [0, "cc", 64, 127], [0, "bend", 8192], [0, "program", 48] ] }
  },
  "tracks": [
    { "id": "t1", "kind": "midi", "name": "Drums", "role": "drums", "color": "#…", "group": "g1",
      "instrument": { "soundfont": "builtin", "bank": 0, "program": 0, "drums": true, "drum_map": "gm" },
      "transpose": 0, "velocity_offset": 0, "delay_ms": 0,
      "parts": [ { "id": "b1", "pattern_id": "p1", "tick_start": 0, "length": 7680, "offset": 0, "mute": false } ],
      "inserts": [], "sends": {}, "automation": [] },
    { "id": "t9", "kind": "audio", "name": "Produktion 3", "clips": [ /* wie v1 */ ] }
  ],
  "groups": [ { "id": "g1", "name": "Rhythmus", "color": null, "mute": false, "solo": false } ]
}
```

- Ist ein Block länger als sein Pattern, wiederholt es sich.
- **Tempo-Rampe:** `"ramp": true` an einem Tempopunkt heißt, das Tempo läuft von ihm gleichmäßig über die Ticks bis zum
  nächsten Punkt (halber Weg in Takten = halber Tempounterschied). Ohne das Feld gilt das Tempo bis zum nächsten Punkt
  und springt dort. Eine Rampe am letzten Punkt hat kein Ziel, sein Tempo gilt weiter. `false` wird nicht gespeichert.
  Bei Tempo `b` am Punkt und Steigung `k` in BPM je Tick vergehen bis `x` Ticks danach `60 / (480·k) · ln(1 + k·x / b)`
  Sekunden. MIDI kennt keine Rampen: Der Export schreibt feine Stufen, beim Einlesen bleiben es Stufen.
- **Gruppen:** `group` an einer Spur nennt ihre Gruppe aus `groups`, jede Spur gehört zu höchstens einer. Die Spuren einer
  Gruppe stehen in `tracks` direkt hintereinander, sonst lehnt der Server den Song ab. Gruppen ohne Spur werden nicht
  gespeichert, ohne Gruppen fehlen beide Felder. Stumm: Eine Spur klingt nicht, wenn sie oder ihre Gruppe stumm ist. Solo:
  Steht irgendwo eine Spur oder Gruppe auf Solo, klingen nur Spuren, die selbst oder deren Gruppe auf Solo stehen. Stumm
  gewinnt. Die eigenen Schalter der Spuren ändern sich dabei nie. `gain_db` (−60 bis 24) und `pan` (−1 bis 1) einer Gruppe wirken
  auf die Summe ihrer Spuren, in Grundstellung (0) fehlen die Felder. Danach kommt `master.gain_db`, in Wiedergabe und Render. Ob eine Gruppe eingeklappt ist, merkt sich nur der Browser.
- **Pattern-Plätze:** `slots` an einer MIDI-Spur nennt zu den Buchstaben `A` bis `H` je ein Pattern aus `patterns`. Ein Platz
  hält sein Pattern im Song, auch wenn kein Block es benutzt. Verkettet wird mit gewöhnlichen Blöcken, eine zweite
  Ablauf-Ebene gibt es nicht. Ohne Plätze fehlt das Feld.
- **Effekte:** `effects` an einer Spur oder Gruppe wirkt vor dem Fader, immer in der Reihenfolge `filter`, `eq`, `compressor`,
  `distortion`, `chorus`. Jeder hat `on` und behält seine Werte, wenn er aus ist. `sends` nennt die Anteile (0 bis 1) für `reverb`
  und `echo`, abgegriffen hinter Fader, Stumm und Solo. Sie gehen an
  den Effekten der Gruppe vorbei, folgen aber ihrem Fader. `returns` am Song stellt Hall und Echo ein, samt Pegel des Rückwegs. Beide
  gehen in die Summe. Was in Grundstellung steht, fehlt. Grenzen: `backend/song_model_fx.py`. Einfrieren rechnet Effekte nicht ein.
- **Seitenkette:** `sidechain` an einer Spur oder Gruppe senkt sie ab, wenn `source` spielt: `{ "on": true, "source": "<Spur>",
  "pitch": 36, "amount_db": 12, "attack_ms": 5, "release_ms": 200 }`. `pitch` ist die Tonhöhe im Pattern, `null` heißt jede Note.
  MIDI-Spuren lösen mit ihren Noten aus, Audiospuren mit ihrem Pegel, beide auch stumm. Zeigt `source` ins Leere, ruht sie.
- **Limiter:** `master.limiter` (`on`, `ceiling_db`, `release_ms`) wirkt nach dem Regler der Summe. Kein Wert liegt danach über
  `ceiling_db`, Spitzen zwischen zwei Werten zählt er nicht. Er verzögert die Summe um 5 ms. Der Klick geht nicht hindurch.
  `loudness_lufs` bleibt ein Zielwert für die Anzeige. Grenzen beider: `backend/song_model_dynamics.py`.
- **Audio-Loops:** `slots` an einer Audiospur nennt zu den Buchstaben `A` bis `H` je einen Loop aus der Bibliothek:
  `{ "source_rel": "tonstudio/clips/….wav", "start_s": 0, "end_s": null, "bars": 4, "gain_db": 0 }`. `bars` (1 bis 256) sind die
  ganzen Takte, die ein Durchlauf füllt. Passt die Länge des Ausschnitts nicht dazu, spielt er schneller oder langsamer, die
  Tonhöhe wandert mit. Weicht sie um mehr als ein Viertel ab, bleibt das Tempo der Datei: Zu lange Loops enden mit den Takten, zu
  kurze lassen den Rest still. Die Quelle wird geprüft wie bei `pads`. Ohne Plätze fehlt das Feld.
- **Eigene Samples:** `pads` an einer MIDI-Spur nennt zu einer Tonhöhe (`"0"` bis `"127"`, die der Note im Pattern, ohne
  `transpose`) ein Sample aus der Bibliothek: `{ "source_rel": "tonstudio/clips/….wav", "start_s": 0, "end_s": null, "tune": 0,
  "gain_db": 0, "pan": 0, "choke": 0 }`. `end_s` liegt nach `start_s`, `null` heißt bis zum Schluss. `tune` sind −24 bis 24 Halbtöne,
  auch Bruchteile. `gain_db` und `pan` haben dieselben Grenzen wie an der Spur. `choke` 1 bis 8 ist eine Gruppe, deren Pads
  sich gegenseitig abschneiden, 0 keine. Die Quelle muss im Projekt liegen und eine Audio-Endung haben, sonst lehnt der Server
  den Song ab. Eine gelöschte Datei hält das Speichern nicht auf. Ohne Pads fehlt das Feld.
- **Eingefrorene Spur:** `"frozen": true` an einer MIDI-Spur heißt, sie spielt fertig gerechneten Klang statt über den
  Synthesizer. Den Klang rechnet der Browser selbst und hält ihn im Speicher, er wird nie gespeichert oder hochgeladen.
  Fehlt er noch oder passt er nicht mehr (Neuladen, neues Tempo, umgebauter Songablauf), spielt solange der Synthesizer.
  `false` wird nicht gespeichert. Gemessen bei 4,5 Minuten ohne Pausen: rund 2 s Rechenzeit je Spur, 48 MB (links und
  rechts gleich) oder 95 MB (stereo). Grenze: 512 MB für alle eingefrorenen Spuren zusammen.
- `bpm` und `time_signature` aus v1 bleiben als Anzeige-Werte und folgen dem ersten Eintrag der Karten.
- Anheben von v1: Tempo-Karte aus `bpm` (sonst 120), Sekunden der Abschnitte werden in Ticks umgerechnet, Spuren
  bekommen `kind: "audio"`. Doppelte Spur-IDs werden eindeutig (`t`, `t-2`), v2 lehnt sie ab. Der v1-Stand bleibt als
  Version liegen.
- Grenzen: 64 Spuren und Gruppen, 100.000 Noten, 200.000 Ereignisse und 2.000 Blöcke je Song, je 20.000 Akkorde, Tempo- und Taktwechsel, je 5.000 Patterns und Clips, 4 MB für Effekte, Automation, Liedtext und Noten zusammen, 16 MB je Anfrage. Darüber eine klare Meldung statt eines trägen Studios.
- **Versionen ausdünnen:** Automatisches Speichern erzeugt viele Stände. Behalten werden die letzten 50, dazu einer je
  Tag und jeder von Hand benannte Stand.
- **Notenvorlage aus Teil 1 (§5.4):** Importierte MIDI-Dateien liegen unverändert unter `scores/`, der Song merkt sich die Herkunft.

## 5. Aufbau der Oberfläche

```
┌ Transport: ▶ ■ ● ⟲  Takt 5.2.1  104 BPM  4/4  Klick  Vorzähler  │ Rückgängig │ gespeichert ✓ ┐
├ Akkorde / Tempo / Taktart ────────────────────────────────────────────────────────────────────┤
├ Abschnitte:  [Intro][Strophe 1    ][Refrain   ][Strophe 2    ][Refrain   ][Outro] ─────────────┤
│ Spuren      │  Arrange: Blöcke auf der Zeitachse                         │ Inspektor            │
│ ● M S Drums │  [Beat A][Beat A][Beat B]…                                 │ Instrument, Transpose│
│ ● M S Bass  │  [Bass 1        ][Bass 2 ]                                 │ Anschlag, Versatz    │
├─────────────┴────────────────────────────────────────────────────────────┴─────────────────────┤
│ Unteres Feld: Pianorolle | Beatcomputer | Liste | Noten | Mischpult | Produzieren               │
└─────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Oben umschaltbar: **Studio** und **Bibliothek**. Alles, was es heute gibt (Songs, Papierkorb, Bibliothek, Clip erzeugen),
bleibt erhalten. Unter 900 px Breite: Anhören, Mischen und Produzieren, die Editoren weisen auf einen größeren Bildschirm hin.

## 6. Funktionen

### 6.1 MIDI-Dateien
- `.mid`/`.midi`/`.kar` (Typ 0 und 1) per Auswahl oder Ziehen, bis 10 MB. Typ 0 wird nach Kanälen auf Spuren verteilt.
- Übernommen werden Noten, Instrumente (auch Wechsel mitten im Stück), Regler, Tonhöhenrad, Tempo- und Taktwechsel, Marken,
  Spurnamen und Text. Was nicht übernommen wird (z. B. SysEx), steht in einem Import-Bericht.
- Enthält die Datei einen Urheberhinweis, wird er angezeigt und mitgeführt.
- Export als MIDI Typ 1: ganzer Song, Auswahl oder eine Spur. Geister-Kopien werden ausgeschrieben.

### 6.2 Transport
Play, Stop, Aufnahme, Loop zwischen zwei Marken, Vor/Zurück je Takt und Abschnitt, Mitlaufen der Ansicht, Klick mit
eigener Lautstärke, Vorzähler (0–2 Takte), Tippen fürs Tempo, Panik-Knopf (alle Noten aus). Leertaste startet und stoppt.

### 6.3 Arrange-Fenster
- Spuren anlegen, umbenennen, färben, sortieren, gruppieren, duplizieren, einfrieren. Stumm und Solo.
- Blöcke malen, verschieben, verlängern (wiederholt), teilen, kleben, kopieren, als Geister-Kopie kopieren, wieder lösen,
  stummschalten. Mehrfachauswahl, Zwischenablage, Raster mit Einrasten, Zoom.
- **Songablauf:** Abschnitte lassen sich als Ganzes verschieben, verdoppeln und löschen. Alle Spuren wandern mit.
  Dazu eine Ablauf-Liste („Intro, Strophe, Refrain ×2 …“) zum Umsortieren.
- **Akkord-Spur:** Akkorde eintragen oder aus den Noten erkennen lassen, als Hilfslinien in der Pianorolle nutzen.
- Tempo- und Taktwechsel auf eigener Leiste, Tempo sprunghaft oder als Rampe.

### 6.4 Pianorolle
- Zeichnen, Radieren, Verschieben, Länge ziehen, Teilen, Kleben, Pinsel für Tonfolgen, Vorhören beim Anfassen.
- Leisten für Anschlagstärke und Regler (Lautstärke, Ausdruck, Haltepedal, Modulation, Tonhöhenrad), auch als Linie oder Kurve.
- Quantisieren (Anfang, Ende, Stärke in %, Triolen, punktiert, Swing), Groove aus einem anderen Pattern übernehmen, Vermenschlichen.
- Transponieren, Umkehren, Spiegeln, Legato, Längen angleichen, doppelte Noten entfernen.
- Tonleiter-Hilfe: Töne außerhalb abdunkeln oder einrasten. Andere Spuren blass im Hintergrund. Schritt-Eingabe.
- Arpeggiator und Akkord-Werkzeug (Akkord mit einem Klick setzen, Umkehrungen).

### 6.5 Beatcomputer
- Raster aus Pads und Schritten: 8 bis 64 Schritte, auch triolisch und mit ungeraden Taktarten. Zeilen aus der Drum-Belegung.
- Je Schritt Anschlag, Wahrscheinlichkeit, Verschiebung und Wirbel (Ratchet). Akzent, Swing, Stumm und Solo je Zeile.
- Pattern A–H mit Kopieren, Variieren, Füllern und Verketten in den Songablauf. Live-Umschalten am Taktende.
- Mitgelieferte Start-Beats (selbst gebaut) und Kits aus der GM-Klangbank.
- **Eigene Samples** je Pad aus der Bibliothek: Anfang/Ende, Tonhöhe, Lautstärke, Panorama, Gruppen, die sich abschneiden (Hi-Hat).
- 16 Pads zum Anspielen mit Maus, Tastatur oder MIDI-Gerät.
- Wahrscheinlichkeiten werden beim Export, Rendern und Produzieren mit festem Startwert ausgewürfelt. Dadurch klingt es jedes Mal gleich.

### 6.6 Einspielen
- Quellen: MIDI-Keyboard (Web MIDI), PC-Tastatur, Bildschirm-Klaviatur. Die letzten beiden gehen ohne Gerät.
- Aufnahme mit Klick und Vorzähler, Loop-Aufnahme (überlagern oder je Runde eine Fassung), Ein- und Ausstieg an festen
  Stellen, Quantisieren beim Einspielen, **nachträgliches Übernehmen** des zuletzt Gespielten.
- Geräte-Auswahl je Spur, Kanal-Filter, Regler zuweisen („lernen“), Verzögerung einstellbar ausgleichen.
- MIDI-Ausgang zu externen Klangerzeugern, wahlweise mit MIDI-Clock.
- Web MIDI gibt es in Chrome, Edge und Firefox, nicht in Safari, und nur über HTTPS oder localhost. Sonst erklärt das
  Studio den Grund, der Rest funktioniert weiter.
- **Tills Keyboard ist derzeit nicht einsatzbereit.** Gebaut und getestet wird mit einem nachgebildeten Gerät. Die Probe
  am echten Gerät ist ein eigener Punkt und bleibt offen, bis er sie gemacht hat.

### 6.7 Produzieren (Lyria 4)
1. Bereich und Spuren wählen, die als Vorlage gelten. Länge 3 bis 307 s, sonst Hinweis vor dem Absenden.
2. Rendern im Browser, Server wandelt in MP3 und speichert die Vorlage als Clip.
3. Auftrag: Stil, Besetzung, was unverändert bleiben muss, Instrumental oder Gesang, Liedtext, Treue
   („eng an der Vorlage“ oder „nur als Inspiration“). Der fertige Prompt ist sichtbar und änderbar.
4. Kosten stehen vorher da. 1 bis 4 Fassungen auf einmal, Erzeugen läuft im Hintergrund weiter, auch nach dem Schließen der Seite.
5. Ergebnis landet als Audiospur im Song. Der Versatz zur Vorlage wird **gemessen** und ausgeglichen (im Test waren es 46 ms).
6. Vergleichen: Umschalten zwischen Vorlage und Fassungen an derselben Stelle, bei gleicher Lautheit. Dazu zwei
   Messwerte (Töne, Rhythmus) als Anhaltspunkt, ausdrücklich nicht als Qualitätsurteil.
7. Nachbearbeiten: Instrument entfernen, hinzufügen, tauschen oder herauslösen, Abschnitt neu, verlängern. Bei
   Instrumentalen durch erneutes Senden (Entfernen ist getestet). Bei Gesang nur, wenn die Probe in Paket H gelingt, sonst neu aus der Vorlage.
- **Ablehnungen verständlich:** `RECITATION` → „Klingt vermutlich zu sehr nach einem bekannten Stück“, `prohibited_content` →
  „Google hat die Vorlage abgelehnt, meist wegen Gesang darin“. Kein automatischer Neuversuch in diesen Fällen.
  Teil 1 wiederholt nur den belegten Zufallsfall `OTHER` einmal, das bleibt so.
- Liedtext-Editor mit Abschnitt-Marken, verbunden mit den Song-Abschnitten, Silbenzahl je Zeile, Textversion je Clip (Teil 1, §5.2).

### 6.8 Mischpult
- Kanalzug je Spur: Lautstärke, Panorama, Stumm, Solo, Pegel mit Übersteuerungs-Anzeige. Gruppen und Summe.
- Effekte je Spur: EQ (4 Bänder), Kompressor, Verzerrung, Filter, Chorus. Als Send: Hall und Echo (im Takt).
- Seitenketten-Pumpen (Bass weicht der Bassdrum), Summen-Limiter, Lautheits-Anzeige (LUFS).
- Automations-Kurven für Lautstärke, Panorama, Sends und Effektwerte. Mix-Stände speichern und vergleichen.

### 6.9 Audiospuren, Mixdown und Export
- Audio-Clips schneiden, verschieben, ein- und ausblenden, überblenden, Tempo anpassen ohne Tonhöhenänderung. Wellenform.
- Mikrofon-Aufnahme auf eine Spur (z. B. eigener Gesang über dem Song). Solche Spuren gehen nie als Vorlage an Lyria.
- Mixdown als WAV (16/24 Bit), FLAC, MP3, dazu Einzelspuren, MIDI, Liedtext und Marken als Export-Paket (Teil 1, §5.3).
- Zielwerte für Lautheit wählbar, Spitzen begrenzt. Der Mixdown klingt wie die Vorschau.

### 6.10 Listen-, Logical- und Noten-Editor
- **Liste:** jedes Ereignis als Zeile, direkt änderbar, filterbar.
- **Logical:** Regeln „wenn … dann …“ (z. B. alle Hi-Hats leiser als 40 löschen), Vorschau der Treffer, eigene Regeln speichern.
- **Noten:** Darstellung mit OpenSheetMusicDisplay (BSD-3-Clause). Das Studio schreibt MusicXML und zeigt es an. Eine
  Quelle für Ansicht, Druck/PDF und Export. Schlüssel, Tonart, Notenwerte glätten (nur Anzeige), Schlagzeug-Notation,
  Akkordsymbole, Liedtext unter den Noten. Bearbeiten: Noten setzen, verschieben, löschen, Länge ändern.
  MusicXML lässt sich auch importieren.

### 6.11 Agenten
- Lesen: Songs, Aufbau, Noten, Akkorde. Vorschlagen: Beat, Basslinie, Melodie, Begleitung, Songablauf, Liedtext, Mix.
- Vorschläge erscheinen als eigene blasse Blöcke, anhörbar im Song. Der Mensch übernimmt oder verwirft (E7 aus Teil 1).
- Produzieren kostet Geld und braucht eine Bestätigung im Lauf. Löschen gibt es nicht.
- Für Hörproben ohne offenen Browser rendert der Server mit Node und derselben Klang-Bibliothek (`backend/render/render.mjs`, gebaut aus
  `frontend/render/`, aufgerufen von `backend/render_run.py`). Der Song klingt wie im Browser (Restsignal höchstens −109 dB). Audiodateien
  entpackt ffmpeg: Versatz 0, bei Dateien mit 44,1 kHz rechnet Chromium die Rate aber anders um, oberhalb von etwa 15 kHz weicht es deshalb ab.

### 6.12 Anbindungen und Extras
- Storyteller-Liedtexte, Video-Editor und Media-Studio über das Export-Paket (M6 aus Teil 1).
- Gesang, Schlagzeug, Bass und Rest aus fremdem Audio trennen (Demucs, Messung vorher), Audio-Referenzen (M5, M3c).
- Aufnahme oder Clip in Noten umwandeln (einstimmig), zum Beispiel eine gesummte Melodie als Startpunkt.
- Vorlagen („Rock-Trio“, „Synthwave“ …) und ein mitgelieferter Beispielsong.

## 7. Technik

- **Klangmotor** (`frontend/engine/`): eine Synth-Instanz je 16 Kanäle, höchstens vier. Jeder Kanal-Ausgang läuft in einen
  eigenen Web-Audio-Kanalzug. Effekte kommen von uns, nicht aus der Bibliothek: Sie warnt, dass Einzelausgänge bei
  eigenen Effekten still sein können.
- **Ablaufplaner:** plant Ereignisse kurz im Voraus auf der Audio-Uhr. Änderungen, Loop und Stumm wirken in der laufenden Wiedergabe.
- **Vorschau = Render:** Derselbe Aufbau läuft in einem Offline-Kontext für Vorlage, Mixdown und Einfrieren.
- **Zustand:** zustand-Speicher mit Befehlen (tun/rückgängig). Reine Funktionen für Zeit, Raster und Noten in `frontend/core/`.
- **Speichern:** automatisch 2 s nach der letzten Änderung. Dazu ein Notfall-Stand im Browser. Bei 409: beide Stände
  behalten und fragen, nie überschreiben.
- **Hochladen:** Der Kern-nginx lässt 64 MB je Anfrage durch. Ein Stereo-Rendering (16 Bit, 44,1 kHz) erreicht das nach
  gut 6 Minuten. Längere Songs und 24 Bit gehen in Teilen hoch.
- **Laden:** Studio, Klang-Bibliothek und Noten-Anzeige erst beim Öffnen. Das Start-Bundle des Kerns darf nicht wachsen (Budget 206.500 Byte).
- **Dateien** höchstens rund 200 Zeilen, Texte Deutsch und Englisch, Hilfe-Artikel wächst mit jeder Etappe.

## 8. Sicherheit

- Es gelten §8 aus Teil 1 und die Projekt-Prüfung jeder Route. Neue Uploads: MIDI, MusicXML, SF2/SF3, Samples, Renderings.
  Geprüft wird der Inhalt, nicht nur die Endung.
- MusicXML ohne externe Verweise lesen, `.mxl` mit Grenzen für Zahl und Größe der entpackten Dateien.
- MIDI-Texte und Namen sind Fremdtext: nur als Text anzeigen, für Agenten als Daten kennzeichnen.
- Der OpenRouter-Schlüssel bleibt auf dem Server. An OpenRouter und Google geht nur, was unter „Produzieren“ gewählt wurde. Das steht auch dort.
- Das Modul-Repo ist **öffentlich**: keine fremden MIDIs, Samples oder Songs einchecken. Testdaten werden erzeugt.

## 9. Etappen

| Etappe | Pakete (je ein PR) | Danach kann man |
|---|---|---|
| **1 MIDI-Studio** | A Klang + Format · B MIDI-Dateien + Transport · C Arrange · D Pianorolle · E Beatcomputer · F Einspielen | selbst Musik bauen und als MIDI mitnehmen |
| **2 Produzieren** | G Lyria 4 · H Liedtext, Vergleichen, Nachbearbeiten | aus der Vorlage einen fertigen Song machen |
| **3 Mischen** | J Mischpult · K Audiospuren, Mixdown, Export | den Song fertig abliefern |
| **4 Profi-Editoren** | L Liste + Logical · N Noten | Feinarbeit und Notenblätter |
| **5 Agenten** | R Werkzeuge und Vorschläge | mit dem Buddy zusammen komponieren |
| **6 Anbindungen** | S Storyteller, Video, Trennen, Vorlagen | Songs überall weiterverwenden |

Reihenfolge: A → B → C, danach D, E und F. G wird nicht vorgezogen (Till, 23.12.: kein Contest-Termin).

## 10. Bewusst nicht dabei

- VST-Plugins: laufen nicht im Browser. Ersatz sind eigene Effekte, Soundfonts und Samples.
- Gleichzeitiges Arbeiten mehrerer Personen im selben Song (weiter per 409 abgesichert).
- Notenblätter aus Fotos oder PDFs erkennen.
- Garantie, dass Lyria Noten exakt spielt. Wer das braucht, nimmt die eigenen MIDI-Spuren in den Mix.

## 11. Risiken

| Risiko | Umgang |
|---|---|
| Einspielen fühlt sich träge an | Verzögerung in Paket F messen, Ausgleich einstellbar. Direkter Ton geht am Ablaufplaner vorbei. |
| Mehrere Synth-Instanzen brauchen zu viel Speicher (die Bibliothek rät davon ab) | In Paket A messen. Ausweg: Spuren einfrieren oder ab Kanal 17 über Gruppen mischen. |
| Google ändert Preis, Regeln oder Modell | Anbieter-Schnittstelle bleibt, Preis kommt live von OpenRouter |
| Ablehnung bei Eigenkompositionen | Klartext-Meldung, Treue lockern, Bereich kürzen. ACE-Step (MIT) bleibt als Plan B dokumentiert. |
| Contest- oder Verkaufsregeln zu KI-Musik | Sidecar hält Vorlage, Modell und Prompt fest. Die Regeln des jeweiligen Contests prüft der Mensch. |
