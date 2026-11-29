# Familie – Kalender und Termine der ganzen Familie an einem Ort

Familie ist der gemeinsame Kalender für alle in deinem Haushalt. Jede Person hat eine Farbe. Termine können
für alle, nur für die Beteiligten oder ganz privat sein. Kalender von Google oder Apple kannst du abonnieren und
siehst sie hier zum Lesen. Die Daten bleiben in HydraHive und liegen im Vault (Tresor), geschützt mit deiner
Vault-PIN.

<!-- shot: /familie | warte 2500 | name=familie-monat -->
![Familienkalender in der Monatsansicht](bilder/familie-monat.webp)

## So startest du

1. Ein Admin installiert das Modul unter **Module** mit **Installieren**.
2. Öffne **Familie** in der Navigation (Gruppe **Arbeiten**, auf der Startseite im Bereich **Zuhause & Privat**).
3. Familie ist ein geschützter Bereich. Du entsperrst ihn mit deiner Vault-PIN.
4. Direkt nach der Installation gehört noch niemand zur Familie. Ein Admin sieht deshalb
   **Du bist noch keiner Person zugeordnet** und klickt **Familie einrichten**. Alle anderen sehen
   **Du gehörst noch nicht zur Familie**, bis ein Admin sie hinzufügt.
5. Unter **Personen** legt der Admin zuerst sich selbst an und wählt bei **HydraHive-Konto** sein Konto. Dann
   folgen die anderen. Wer ein Konto hat, wird damit verknüpft und sieht erst dann Termine. Kinder oder
   Haustiere brauchen kein Konto.
6. Unter **Kalender** legt der Admin mindestens einen Kalender an, zum Beispiel „Familie“. Gibt es noch keinen,
   steht auf der Seite **Die Familie ist noch nicht eingerichtet**.
7. Trag mit **Termin** oben rechts den ersten Termin ein.

## Was du damit machen kannst

### Kalender ansehen
Oben wählst du die Ansicht: **Monat**, **Woche**, **Tag** oder **Liste**. Mit den Pfeilen blätterst du,
**Heute** springt zurück zum heutigen Tag. Der heutige Tag ist hervorgehoben, in Woche und Tag zeigt eine rote
Linie die aktuelle Uhrzeit. Hat ein Tag im Monat mehr als drei Termine, führt **+ N weitere** zur Tagesansicht.
Auf schmalen Bildschirmen (Handy) erscheint statt des Monats die Liste.

<!-- shot: /familie | klick "Woche" | warte 1500 | name=familie-woche -->
![Wochenansicht mit Zeitraster](bilder/familie-woche.webp)

### Heute und morgen
Über dem Kalender zeigt die Kachel **Heute und morgen** die Termine der nächsten zwei Tage, jeweils in der Farbe
des Termins (ohne eigene Farbe in der Farbe der ersten Person). Ein Klick öffnet den Termin. Sind es mehr als vier Termine an einem Tag, führt **+ N weitere** zur Tagesansicht. Bleibt die Seite über Mitternacht
offen, springt die Kachel von selbst auf den neuen Tag; die Seite prüft das jede Minute.

### Familie an der Wand (Vitrine)
Ist auch das Modul **Vitrine** da, zeigt deren Statuszentrale am Gehäuse einen Bereich **Familie**: die Termine von heute und
morgen, aber nur die mit der Sichtbarkeit **Alle**, mit Uhrzeit (oder „ganztägig“), Titel und den Farben der Beteiligten.
Ort, Notiz, Kalendernamen und Namen erscheinen dort nie, private und „Nur Beteiligte“-Termine auch nicht als „belegt“.
Weil die Wand ohne Anmeldung läuft, fragt sie nicht nach der PIN; deshalb gilt für sie nur diese freigegebene Auswahl.

### Termine eintragen
**Termin** öffnet den Dialog. Ein Klick auf einen freien Tag im Monat oder auf eine Uhrzeit in Woche und Tag
geht auch. Du trägst **Titel**, **Von** und **Bis** ein oder schaltest **Ganztägig** ein, dazu den **Ort**.
Unter **Wer ist dabei?** tippst du die Personen an, darunter wählst du die **Wiederholung**. Unter
**Mehr Einstellungen** findest du **Kalender**, **Farbe**, **Wer sieht den Termin?** und **Notiz**.

<!-- shot: /familie | klick "Termin" | warte 1200 | name=familie-termin -->
![Dialog für einen neuen Termin](bilder/familie-termin.webp)

**Wer sieht den Termin?**
- **Alle**: alle in der Familie.
- **Nur Beteiligte**: nur du und die angetippten Personen, die ein Konto haben.
- **Privat**: nur du. Auch Admins sehen ihn nicht.

Ändern und löschen kann einen Termin nur, wer ihn angelegt hat.

### Wiederholungen
Unter **Wiederholung** wählst du **Täglich**, **Wöchentlich** (mit den Wochentagen), **Monatlich**
(auch **Am letzten Tag des Monats**) oder **Jährlich**. Dazu kommen der Abstand (**Alle** … Tage, Wochen,
Monate, Jahre) und das **Ende**: **Nie**, **Am Datum** oder **Nach** einer Anzahl Terminen.
Änderst oder löschst du einen Termin einer Serie, fragt HydraHive nach:
- **Nur dieser Termin**: Der Tag wird verschoben oder fällt aus, die Serie läuft weiter. Ein verschobener Termin
  lässt sich mit **Wieder einsetzen** zurückholen. Hast du Personen, Kalender, Sichtbarkeit oder Wiederholung
  geändert, geht das nicht. Diese Angaben gelten immer für die ganze Serie.
- **Ganze Serie**: Alle Termine ändern sich. Änderst du dabei Zeit oder Wiederholung, gelten verschobene oder
  abgesagte Einzeltermine danach nicht mehr. Darauf weist der Dialog hin.

### Kalender und Personen filtern
In der Seitenleiste blendest du einzelne **Kalender** aus und ein. Tippst du **Personen** an, siehst du nur
deren Termine. Ohne Auswahl siehst du die Termine aller. Ist durch die Auswahl alles ausgeblendet, holt
**Alles zeigen** die Termine zurück.

### Als Datei laden und einlesen
In der Seitenleiste lädt das Download-Symbol neben einem Kalender ihn als Datei (.ics).
**Alle Kalender als .ics laden** nimmt alle auf einmal. Die Datei kannst du in Apple Kalender oder
Google Kalender importieren. Es landen nur Termine darin, die du selbst sehen darfst.
Mit dem Upload-Symbol liest du eine .ics-Datei (höchstens 5 MB) in einen Kalender ein (nicht in ein Abo). Liest du dieselbe
Datei noch einmal ein, werden die Termine aktualisiert und nicht verdoppelt. Eingelesene Termine sind zuerst
**Nur Beteiligte**, also nur für dich sichtbar.

### Kalender von Google oder Apple abonnieren (Admins)
Unter **Familie einrichten** steht **Kalender abonnieren**. Trag unter **Name** einen Namen und unter
**Adresse des Kalenders** die Adresse ein und klicke **Abonnieren**. Adressen mit `webcal://` werden umgewandelt, erlaubt
sind nur Adressen mit `https://`. HydraHive holt den Kalender alle 30 Minuten ab, mit **Jetzt abholen** sofort.
Beim Abo steht, wann zuletzt abgeholt wurde und ob es ein Problem gab.
Abonnierte Kalender haben in der Seitenleiste ein eigenes Symbol. Ihre Termine kann man nur lesen. Es wird nichts
an Google oder Apple gesendet.

<!-- shot: /familie | klick "Familie einrichten" | warte 1500 | name=familie-einrichten -->
![Familie einrichten mit Personen und Kalendern; das Abo-Formular folgt weiter unten](bilder/familie-einrichten.webp)

Bei Google findest du die Adresse in den Kalender-Einstellungen unter „Geheime Adresse im iCal-Format“.
Diese Adresse ist ein Geheimnis: Wer sie kennt, sieht den ganzen Kalender. HydraHive zeigt sie nach dem Speichern
nie wieder an, nur den Rechnernamen. Abos verwalten nur Admins.

## Mit Buddy und Agenten

Zwei Werkzeuge stehen bereit:
- `familie_termine_lesen`: liest die Termine in einem Zeitraum, auf Wunsch nur für eine Person oder einen
  Kalender. Frag zum Beispiel: „Was steht diese Woche an?“ oder „Hat Oma nächste Woche einen Arzttermin?“
- `familie_termin_anlegen`: trägt einen Termin ein. Sag zum Beispiel: „Trag Oma Dienstag 10 Uhr Augenarzt
  ein.“ Ohne Ende dauert der Termin eine Stunde.

Der Agent sieht nur, was du selbst sehen darfst. Ein Termin, den er anlegt, gilt als von dir angelegt und ist
**Nur Beteiligte**, außer du sagst ausdrücklich „für alle“ oder „privat“.
Was nicht geht:
- Termine ändern, verschieben, absagen oder löschen und Wiederholungen anlegen.
- In abonnierte Kalender eintragen. Gibt es mehrere eigene Kalender, fragt der Agent, welcher gemeint ist.
- Bei gesperrtem Vault lesen oder anlegen.
- Über WhatsApp oder andere Kanäle. Die Werkzeuge arbeiten nur in HydraHive.

## Gut zu wissen

- Alle Zeiten sind in der Zeitzone der Familie (Standard: Europe/Berlin), auch wenn dein Gerät anders
  eingestellt ist.
- Wer keiner Person zugeordnet ist, sieht **Du gehörst noch nicht zur Familie** und keine Termine.
- Gibt es nur abonnierte Kalender, lässt sich nichts eintragen. Dann zuerst unter **Familie einrichten** einen
  eigenen Kalender anlegen.
- Löscht ein Admin einen Kalender, in dem Termine anderer liegen, lehnt HydraHive das ab. Erst räumen die
  Besitzer ihre Termine auf.

*Stand: Familie 0.7.5, 29.11.2026*
