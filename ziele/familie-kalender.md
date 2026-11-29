# Zieldokument: Familie – Etappe 1 „Kalender und Termine“

Stand 29.11.2026, Design vom Buddy nach dem Gespräch mit Till. Gehört zu Task 76284c08 (Familienplaner).

## Absicht und Warum

Till will alles, was die Familie betrifft, an **einem Ort** haben. Gewählt ist **Weg B**: Ein neues Modul
**Familie** ist das gemeinsame Dach. Die vorhandenen Module (Patientenakte, Haushaltsbuch, Tasks, Notizbuch,
Vitrine) bleiben eigenständig, und ihre Daten gehen nicht verloren.

**Anfang ist der Kalender mit Terminen.** Er soll Import und Export für Apple und Google können. Anlass
(Task 76284c08): Viele Arzttermine der Schwiegereltern, Till hat seine Termine bei Google, Bibi bei Apple.

Vorbild ist **Yuvomi** (github.com/ulsklyc/yuvomi, MIT, © 2026 ulsklyc). Wir übernehmen **Ideen, Abläufe und
Datenmodell**, aber keinen Code, weil Yuvomi ein anderer Stack ist (Node, Vanilla-JS). Wo wir eine Idee
sichtbar übernehmen, steht der MIT-Hinweis in `familie/THIRD-PARTY.md`.

**Die Oberfläche ist das Wichtigste:** ausgefeilt, ohne Erklärung bedienbar, und sie muss wie der Rest von
HydraHive aussehen (Cockpit-Bausteine, Cockpit-Farben). Dazu kommen Bilder im Hydra-Stil wie im übrigen
System (Kachelbild, Leer-Zustände).

## Ziele (Etappe 1)

1. **Modul `familie`** im Bereich „Zuhause & Privat“ (`area: "zuhause"`), Menüpunkt **Familie**, Seite `/familie`.
2. **Personen der Familie:** eine kleine Liste mit Name, Farbe und optionalem HydraHive-Konto. Kinder,
   Schwiegereltern oder Haustiere dürfen Personen **ohne** Login sein (Yuvomi DECISIONS §4). Jede Person hat eine
   Farbe, die im Kalender ihre Termine färbt.
3. **Kalender** mit den Ansichten **Monat**, **Woche**, **Tag** und **Liste** (Agenda). Pfeile ‹ ›, **Heute**,
   und ein gut sichtbarer Knopf **+ Termin** oben rechts. Heute ist hervorgehoben, Wochenenden sind erkennbar.
   Bei zu vielen Terminen an einem Tag steht „+ N weitere“.
4. **Termine:** Titel, Beginn und Ende oder **ganztägig**, Ort, Notiz, eine oder mehrere **Personen**, Farbe
   (sonst die Farbe der ersten Person), **Wiederholung** (täglich, wöchentlich an bestimmten Wochentagen,
   monatlich, jährlich, Ende nach Datum oder Anzahl) und **Sichtbarkeit**: **Alle** / **Nur Beteiligte** /
   **Privat** (Yuvomi: eine Sichtbarkeits-Sprache). Einzelne Termine einer Serie lassen sich verschieben oder
   absagen, ohne die Serie zu zerstören.
5. **Mehrere Kalender** (z. B. „Familie“, „Arzt“, „Schule“) mit Farbe, ein- und ausblendbar.
6. **Import und Export:**
   - **Export als .ics-Datei** (ein Kalender oder alle sichtbaren). Die Datei lässt sich in Apple Kalender und
     Google Kalender importieren.
   - **Import einer .ics-Datei.** Doppelte Termine (gleiche UID) werden beim zweiten Import nicht verdoppelt,
     sondern aktualisiert.
   - **Kalender von Google und Apple abholen (Abo):** eine ICS-Adresse eintragen (z. B. Google „geheime Adresse im iCal-Format“,
     Apple „öffentlicher Kalender“, Schulferien, Müllabfuhr). HydraHive holt sie regelmäßig (Job) und zeigt sie
     nur lesend an.
7. **Agenten-Werkzeuge:** `familie_termine_lesen` (Zeitraum, Person) und `familie_termin_anlegen`. Damit kann
   man dem Buddy sagen: „Trag Oma Dienstag 10 Uhr Augenarzt ein“ oder „Was steht diese Woche an?“.
8. **Kachel „Heute“** auf der Familienseite: die Termine von heute und morgen, nach Person gefärbt.
9. **Bilder:** Kachelbild `familie.webp` für Startseite und Bereich, ein Leer-Zustand-Bild für „noch keine
   Termine“, jeweils nach `generated/hydra-design/HYDRA-PROMPT-VORLAGE.md`. Hilfe-Seite mit Screenshots vom
   Handbuch-Container (Märchen-Daten).
10. **Hilfe-Seite** `familie/frontend/help/de/familie.md` nach `ziele/hilfe-aktuell.md`.

## Nicht-Ziele (Etappe 1)

- **Nichts wird an Google oder Apple gesendet** (kein Abo-Link, kein Hochladen, kein zweiseitiger Abgleich).
- Kein Abholen über OAuth oder CalDAV in Etappe 1. Abgeholt wird über die iCal-Adressen, die Google („Geheime
  Adresse im iCal-Format“) und Apple („Öffentlicher Kalender“) selbst anbieten. Das braucht keine Zugangsdaten.
- Keine Kontakte, kein Einkauf, keine Aufgaben, keine Gesundheit in dieser Etappe.
- Keine Umbauten an Patientenakte und Haushaltsbuch. Die Personenliste wird später mit deren Personen verknüpft.
- Keine Push-Benachrichtigungen. Erinnerungen laufen in Etappe 1 über den Butler (Zeitplan), nicht über einen
  eigenen Benachrichtigungsdienst.

## Anti-Ziele (was es zum Fehlschlag machte, obwohl es technisch läuft)

- Die Oberfläche braucht eine Erklärung, um einen Termin anzulegen.
- Sie sieht anders aus als der Rest von HydraHive (fremde Farben, eigene Abstände, eigenes Layout).
- Ein Import verdoppelt Termine oder löscht vorhandene.
- Ein privater Termin ist für andere sichtbar, auch nicht für Admins (Yuvomi DECISIONS §1: Privatsphäre geht vor
  Admin-Bequemlichkeit).
- Ein Termin um 23 Uhr landet nach Export oder Import auf dem falschen Tag (Zeitzone, Sommerzeit).

## Grenzen und Vorgaben

- **Modul** im Repo `hydrahive2-modules`, Ordner `familie/`, nach dem Muster von `example/` und `haushaltsbuch/`
  (Manifest, `backend/__init__.py` mit `register(ctx)`, `migrations/`, `frontend/index.tsx` mit `routes`, `nav`,
  `i18n`). Tabellen mit Präfix `module_familie_`.
- **Rechte:** Jeder Endpunkt über `require_principal` mit fester `user_id`, keine Prüfung über den Benutzernamen.
  Eine Familie ist ein Haushalt. Etappe 1 hat **eine Familie pro Instanz**, und Mitglieder sind die HydraHive-Nutzer,
  die ein Admin in der Personenliste mit einem Konto verknüpft. Wer nicht verknüpft ist, sieht das Modul leer
  mit dem Hinweis „Bitte einen Admin, dich zur Familie hinzuzufügen“.
- **Sichtbarkeit** wird **im Backend** gefiltert, nie nur im Frontend. **Privat** sieht nur die Person, die den
  Termin angelegt hat. **Nur Beteiligte** sehen die angelegte Person und die verknüpften Konten der beteiligten
  Personen. Admin-Rolle hebt das nicht auf.
- **Zeiten:** gespeichert als UTC plus IANA-Zeitzone der Familie (Standard `Europe/Berlin`). Ganztägige Termine
  als reines Datum. Wiederholungen werden **zur Laufzeit** expandiert (Regel `RRULE`, Untermenge wie oben),
  Ausnahmen als eigene Zeilen.
- **Python-Pakete:** Module können heute keine eigenen Pakete mitbringen. Deshalb: ICS lesen und schreiben mit
  **`icalendar`** und Wiederholungen mit **`python-dateutil`** (ist schon installiert). `icalendar` kommt als
  Kern-Abhängigkeit in `core/pyproject.toml`, mit Deckel auf die nächste Major-Version wie die übrigen Pakete
  und Begründung im Kommentar. Das ist ein **eigener kleiner Kern-PR vor** dem Modul.
- **Fremde Abos holen:** Job alle 30 Minuten, nur `https://`, Zeitlimit, Größenlimit 5 MB, kein Abruf von
  privaten Netzadressen (Schutz vor SSRF), Fehler werden am Abo angezeigt statt still verschluckt.
- **Oberfläche:** nur Kern-Bausteine (`@/shared/ui`, Cockpit-Dialoge `@/features/cockpit/admin/ui/AdminDialog`,
  `EmptyState` aus `@/shared/EmptyState`) und Cockpit-Farben. Der
  Test „Alter Look entfernt“ (Muster `example/frontend/altlook.test.ts`) gilt auch hier. Deutsche und englische
  Texte in `i18n`. Auf schmalen Bildschirmen wird die Monatsansicht zur Liste.
- **Bilder** nach Hydra-Vorlage (5 Köpfe, 4 Beine, keine Arme). Buddy erzeugt und prüft sie. Das Leer-Bild liegt
  im Modul unter `familie/frontend/assets/leer.webp` (wie bei 10 anderen Modulen). Kachelbilder sind eine feste
  Kern-Liste (`frontend/src/shared/brand/tileArt.ts`, `frontend/public/kacheln/`). Für `familie.webp` gibt es
  deshalb einen **zweiten kleinen Kern-PR** (Bild plus Eintrag `"/familie"`). *Entscheidung Buddy:* Till will
  Bilder wie im übrigen System, und der PR ist eine Zeile plus Bild. Einen Mechanismus für Modul-Kachelbilder
  bauen wir nicht.
- **Bereich:** `area: "zuhause"` steht an `nav[]` in `frontend/index.tsx` (Muster `haushaltsbuch/frontend/index.tsx`),
  nicht im Manifest.
- **Agenten-Werkzeuge:** `ToolContext.user_id` ist der **Benutzername** (`runner.py`, Sessions). Die Werkzeuge
  rechnen ihn über `get_by_username` in die feste Nutzer-ID um und prüfen dann dieselben Regeln wie die Oberfläche.
  Ein Nutzer, der nicht mit einer Person verknüpft ist, bekommt auch über Werkzeuge nichts zu sehen und kann nichts
  anlegen. *Entscheidung Buddy:* Ein vom Agenten angelegter Termin gilt als vom Sitzungsbesitzer angelegt und
  bekommt standardmäßig **Nur Beteiligte** (beteiligt sind die genannten Personen und der Sitzungsbesitzer). Nur wenn
  der Nutzer es ausdrücklich sagt, setzt der Agent „Alle“ oder „Privat“. So landet ein Arzttermin nie aus Versehen
  bei allen.
- **SSRF-Schutz** für fremde Abos über den Kern-Baustein `hydrahive.net.ssrf` (`validate_outbound_url`,
  `safe_async_client`). Größen- und Zeitlimit setzt das Modul.
- Kleine PRs: erst die Kern-PRs (Abhängigkeit, Kachel), dann Modul-Grundgerüst, dann Kalender-Oberfläche, dann Import/Export,
  dann Abos, dann Werkzeuge, Hilfe und Bilder.

## Fremde .ics-Dateien sicher einlesen (Security-Review bee20e09, 29.11.)

`icalendar` begrenzt selbst nichts. Für Datei-Import **und** Abholen gilt:
1. **Größe vor dem Parsen:** Download mit `safe_async_client` streamen und bei mehr als 5 MB abbrechen, Upload-Limit
   am Endpunkt. Erste Zeile muss `BEGIN:VCALENDAR` sein.
2. **Zeitlimits getrennt:** HTTP-Timeout und das Parsen in `asyncio.to_thread` mit `wait_for` (z. B. 20 s).
3. **Verschachtelung:** nur direkte `VEVENT`-Kinder von `VCALENDAR` verarbeiten (`cal.subcomponents`), tiefere
   Schachtelung verwerfen (Grundlage von CVE-2026-55099).
4. **Keine `==`/`in`-Vergleiche auf Komponenten.** Dedup nur über `UID` (+ `RECURRENCE-ID`) als Strings.
5. **Anzahl:** höchstens 10 000 Termine je Quelle, sonst sichtbarer Fehler „zu groß“.
6. **Wiederholungen:** nur fensterweise expandieren (`between()`), Obergrenze je Serie, `FREQ` unter `DAILY`
   ablehnen, `INTERVAL=0` ablehnen, `COUNT` kappen, `EXDATE`/`RDATE` zählen.
7. **Feldlängen** kürzen (Titel, Ort, Notiz), `ATTACH`/`URL` nie nachladen, HTML nie rendern.
8. **Zeitzonen:** `TZID` nur gegen `zoneinfo.available_timezones()` auflösen, sonst Familien-Zeitzone + Warnung.
   Googles `X-WR-TIMEZONE` mit Floating-Zeiten behandeln. Keine `VTIMEZONE`-Blöcke übernehmen.
9. **Fehler isolieren:** jedes `VEVENT` einzeln, kaputte zählen und am Kalender anzeigen.
10. **Abo-Termine nur lesend**, Dedup je `(kalender_id, uid)`, eigene Termine nie überschreiben.
11. **Tests mit Gegenprobe:** Tiefe-26-Fixture abgelehnt oder < 1 s, 6-MB-Fixture abgelehnt, `FREQ=SECONDLY` begrenzt.

## Ansätze (entschieden)

- **A) Ein großes neues Familienmodul**, das Patientenakte und Haushaltsbuch ersetzt. Am meisten Aufwand und das
  höchste Risiko für vorhandene Daten.
- **B) Gemeinsames Dach über die vorhandenen Module (gewählt von Till).** Neues Modul „Familie“ mit Personen,
  Kalender und später Erinnerungen und Kontakten. Die vorhandenen Module bleiben, und es geht nichts verloren.
- **C) Yuvomi selbst betreiben und per MCP anbinden.** Schnell, aber zwei Systeme mit zwei Logins und eine
  fremde Oberfläche.

Für den Abgleich mit Google und Apple: **erst Import, Export und Abos (Etappe 1)**, **dann zweiseitig über
CalDAV und Google (Etappe 2)**. Etappe 1 braucht keine Zugangsdaten und deckt den Alltag schon ab.

## Was Till entschieden hat

- **Nur abholen, nichts senden (29.11.):** HydraHive holt Termine von Google und Apple, schickt aber nichts dorthin.
  Es gibt keinen Abo-Link und keinen Rückweg. Der frühere Punkt F7 (Abo-Link) entfällt. Auch Etappe 2 holt nur ab.
  *Entscheidung Buddy:* Der Datei-Export (.ics zum Herunterladen) bleibt, weil Till anfangs Export wollte und eine
  Datei herunterzuladen nichts an Google oder Apple sendet.
- **Familie mit PIN (29.11.):** Das Manifest bekommt `"vault": true` wie Haushaltsbuch und Patientenakte. Die
  Oberfläche fragt nach der PIN (`423 vault_locked`, Ablauf wie dort). Für Agenten-Werkzeuge gilt die
  Kern-Regel aus `vault-agenten` (#748/#749, 22.11.), die §4.1 von `docs/specs/vault.md` abgelöst hat: Sie stehen als
  `sensitive_tools` im Manifest, liefern also nur bei entsperrtem Vault Daten und nie über Kanäle (WhatsApp & Co.).
  Die Sichtbarkeitsregeln gelten zusätzlich. *Korrektur Buddy 29.11. bei F9.*

- Weg B, Kalender und Termine zuerst, Import und Export für Apple und Google.
- Die Oberfläche passt zum HydraHive-Design, mit Bildern wie im übrigen System.
- Viel von Yuvomi abschauen.
- Heute durchbauen.

## Was der Umsetzung überlassen bleibt

- Aufteilung in Dateien und Komponenten, Namen der Tabellen und Endpunkte (mit Präfix).
- Wie die Woche und der Tag gezeichnet werden (Zeitraster), solange es zu den Cockpit-Bausteinen passt.
- Welche Felder beim ICS-Import über `SUMMARY`, `DTSTART`, `DTEND`, `RRULE`, `EXDATE`, `LOCATION`,
  `DESCRIPTION`, `UID` hinaus übernommen werden.

## Etappe 2 (nicht jetzt, nur zur Einordnung)

Abholen auch privater Kalender ohne geteilte Adresse: Google (OAuth, nur Lesen, Muster `api/routes/llm_oauth.py`)
und Apple/iCloud über CalDAV mit App-Passwort, **nur lesend**, ohne Rückweg (Till 29.11.: nichts senden). Danach: Kontakte, Erinnerungen über eine zentrale Tabelle, Familien-
Startseite mit Kacheln aus Patientenakte und Haushaltsbuch, Wand-Modus für die Vitrine.

## Etappe 2a: Wand-Modus in der Vitrine (Till 29.11.2026: „ja mache a“)

**Entscheidungen Till:**
- **Was:** Nur Termine mit Sichtbarkeit **Alle**, von heute und morgen. Gezeigt werden nur Uhrzeit (oder „ganztägig“),
  Titel und die Farben der beteiligten Personen. **Kein Ort, keine Notiz, keine Namen von Kalendern.** Private und
  „Nur Beteiligte“-Termine erscheinen nie, auch nicht als „belegt“.
- **Bewusste Ausnahme von `ziele/vault-agenten.md`:** Die Vitrine-Statuszentrale läuft ohne Anmeldung (Kiosk-Schlüssel,
  nur `127.0.0.1`). Für genau diesen Bereich liest sie Familie ohne entsperrten Vault, weil die Termine ohnehin für alle in
  der Familie freigegeben sind. Die Ausnahme gilt nur für die Vitrine-Route, nicht für Agenten-Werkzeuge oder andere Wege.
- **Wo:** Neuer Bereich **Familie** in der bestehenden Statuszentrale der Vitrine (`vitrine/SPEC-STATUSZENTRALE.md`), wie
  die anderen Bereiche ein- und ausschaltbar und einer Seite 1–3 zuordenbar. Eine eigene Vollbild-Seite (Tablet) kommt
  später, wenn gewünscht.

**Umsetzung (Rahmen):**
- Familie stellt eine kleine, feste Lesefunktion bereit (z. B. `familie/backend/wall.py`), die nur Termine mit
  `visibility = 'all'` von heute und morgen in der Zeitzone der Familie liefert, mit Serien aufgelöst und nur den
  erlaubten Feldern. Sie nutzt nicht `visible_sql` eines Nutzers, sondern filtert fest auf `all`.
- Die Vitrine liest sie wie andere Bereiche über das geladene Modul (Muster `dash_home.py` mit `sys.modules`). Fehlt das
  Modul, ist der Bereich `null`. Texte gehen durch die Schwärzung und werden gekürzt.
- Abo-Termine (Kalender von Google/Apple) zählen mit, weil sie `visibility = 'all'` haben.

**Abnahme-Punkte:**
- **W1** Familie: Lesefunktion liefert nur `all`-Termine von heute/morgen (Familien-Zeitzone, Serien aufgelöst, Ausnahmen
  beachtet), nur Uhrzeit/ganztägig, Titel, Personenfarben. Test: private und „Nur Beteiligte“-Termine fehlen
  (Gegenprobe ohne Filter rot), Ort/Notiz nie im Ergebnis.
- **W2** Vitrine: neuer Bereich `familie` in Daten-Route, Seite und Cockpit (an/aus, Seite 1–3). Fehlt Familie → `null`,
  Route antwortet trotzdem. Bestehende Prüfung (Kiosk-Schlüssel, nur `127.0.0.1`) unverändert. Tests.
- **W3** Hilfe-Artikel Vitrine und Familie um einen Satz ergänzt (was die Wand zeigt und was nie).

## Abnahme-Punkte

- **K2** Kern: Kachelbild `familie.webp` in `frontend/public/kacheln/` und Eintrag `"/familie"` in
  `frontend/src/shared/brand/tileArt.ts`. Bild nach Hydra-Vorlage geprüft.
- **K1** Kern: `icalendar` als Abhängigkeit in `core/pyproject.toml` mit Deckel und Begründung, Import-Test
  grün, CI grün.
- **F1** Modul `familie` lässt sich installieren, erscheint unter „Zuhause & Privat“ als **Familie**, Migrationen
  laufen, `"vault": true` (Oberfläche fragt nach der PIN). Ein nicht verknüpfter Nutzer sieht den Hinweis statt Daten.
- **F2** Personen: Admin legt Personen mit Name und Farbe an, optional mit Konto verknüpft. Personen ohne Konto
  sind möglich. Test für die Rechte (Nicht-Admin darf keine Personen anlegen).
- **F3** Termine: anlegen, ändern, löschen. Ganztägig, mehrere Personen, Wiederholung mit Ausnahmen
  (Einzeltermin verschieben, absagen). Tests für die Expansion inklusive Monatsende und Sommerzeit-Wechsel.
- **F4** Sichtbarkeit im Backend: Privat und Nur Beteiligte sind für andere unsichtbar, auch für Admins. Je
  ein Test mit Gegenprobe (ohne Filter rot).
- **F5** Oberfläche: Monat, Woche, Tag, Liste. Heute-Knopf, Pfeile, „+ Termin“, Termin-Dialog, Farben pro
  Person, „+ N weitere“, Kalender ein- und ausblenden, mobile Liste. Nur Kern-Bausteine, Altlook-Test grün,
  i18n de und en.
- **F6** ICS-Export (Datei) und ICS-Import (Datei) mit Rundlauf-Test: exportieren, importieren, gleiche Termine,
  keine Doppelten beim zweiten Import, Zeiten über Sommerzeit hinweg korrekt.
- **F8** Abholen von Google und Apple: ICS-Adresse eintragen (auch `webcal://`, wird zu `https://`), Job holt sie, nur https, Größen- und Zeitlimit, keine privaten
  Netzadressen. Fehler sichtbar am Abo. Tests inklusive SSRF-Gegenprobe.
- **F9** Agenten-Werkzeuge `familie_termine_lesen` und `familie_termin_anlegen` beachten die Sichtbarkeit. Test.
- **F10** Hilfe-Seite nach `ziele/hilfe-aktuell.md` mit Shot-Anweisungen. Kachel „Heute“. Kachelbild und
  Leer-Zustand-Bild eingebaut.
