# Zieldokument: HydraHive-Browser-Erweiterung (Chrome)

> **Status:** Entscheidungen F1–F8 von Till am 29.11.2026 bestätigt („passt“). Bauherren-Prüfung 92e2557d eingearbeitet. Design von Till am 29.11.2026 freigegeben (Bau etappenweise, Plan je Etappe folgt).
> **Auslöser:** Till, 29.11.2026 abends (Task d0185f5f). Weg A gewählt („ja a passt“).

## 1. Absicht und Warum

Till betreibt mehrere HydraHive-Server (.4 HydrahiveHome, .2 hydrahive-master, VPS) und wechselt zwischen ihnen. Er will
**eine Chrome-Erweiterung**, die:
- alle eigenen Server kennt (Liste **selbst gepflegt** in der Erweiterung, nichts fest eingebaut), mit Beschreibung und
  Zugang,
- Dinge aus dem Browser an HydraHive schickt (Link, markierter Text, Seite),
- an Familie angebunden ist (Termine sehen und anlegen),
- **in beide Richtungen** funktioniert: Der Buddy darf Tills **echten** Browser bedienen (Tabs/Fenster öffnen, Screenshot,
  Seite lesen, später klicken und tippen).

Warum: Der vorhandene Browser-Werkzeug `web_browser` (`core/src/hydrahive/tools/web_browser.py`) läuft headless auf dem
Server und kennt Tills Logins nicht. Viele Aufgaben scheitern daran, dass der Buddy nicht sieht, was Till sieht.

## 2. Ziele, Nicht-Ziele, Anti-Ziele

**Ziele**
- Server-Liste in der Erweiterung, vom Nutzer gepflegt (hinzufügen, umbenennen, Beschreibung, Reihenfolge, entfernen).
- Sichere Kopplung je Server ohne gespeichertes Passwort; jede Kopplung im Cockpit sichtbar und einzeln widerrufbar.
- Link-Transfer, Familie im Popup, Fernsteuerung durch den Buddy (erst lesen, dann handeln).

**Nicht-Ziele (diese Etappen)**
- Firefox/Safari, Chrome Web Store (Verteilung erst als „entpackte Erweiterung“ bzw. per Richtlinie).
- Passwort-Manager-Funktionen, Speichern fremder Zugangsdaten.
- Mobile Browser.

**Anti-Ziele (wäre ein Fehlschlag, obwohl es technisch läuft)**
- Ein Agent liest oder bedient unbemerkt Bank, Mail oder andere eingeloggte Seiten.
- Die Erweiterung speichert Tills HydraHive-Passwort oder einen Vollzugriffs-Schlüssel.
- Fernsteuerung ist erreichbar für Spezialisten, Reviewer, Aufträge anderer Nutzer oder Läufe aus WhatsApp & Co.
- Webseiten-Text bringt den Agenten dazu, Dinge zu tun, die Till nicht wollte (Prompt-Injection).
- Die Werkzeug-Liste eines Agenten ändert sich mitten im Gespräch (Prompt-Cache, Memory `till.prompt_cache_heilig`).

## 3. Grenzen und Vorgaben (aus Gespräch und Bestand)

- **Server-Liste selbst gepflegt** (Till, 29.11.): nichts fest eingebaut.
- **Fernsteuerung nur für den Buddy** des Nutzers (Kern-Merkmal `is_buddy`, `agents/effective_tools.py`; **nicht** das
  Template `buddy` – das bekommen auch andere Master-Agenten, `agents/_binding.py:default_template_for`). **Projekt-Agenten nur mit Extra-Schalter**
  je Agent, vom Besitzer gesetzt, Standard aus. **Alle anderen nie.** Die Freigabe wird **nicht** über `ask_agent`
  weitergegeben (Till, 29.11.).
- **Ein Schalter, keine Werkzeug-Listen** für Menschen (Memory `till.ui_keine_tool_listen`).
- **Prompt-Cache:** Die Browser-Werkzeuge stehen beim Buddy **immer** in der Liste. Ist die Fernsteuerung aus oder kein
  Browser verbunden, antworten sie mit einem festen Hinweis. Der Schalter für Projekt-Agenten wirkt ab dem nächsten Lauf.
- **Tresor:** Familie-Daten nur bei entsperrtem Vault (`ziele/vault-agenten.md`); Regeln 4, 4a, 4b gelten sinngemäß für die
  Fernsteuerung (nie aus Kanälen, nie in Aufträgen oder Läufen anderer Nutzer).
- **Kern-Bausteine nutzen:** Kopplung nach dem Muster der Compute-Knoten (`compute/enrollment.py`: Einmal-Token, Digest,
  Ablauf; WebSocket `api/routes/compute_channel.py`), Bestätigung über den vorhandenen Ablauf
  (`runner/_runner_tools.py`, `ALWAYS_CONFIRM` / `tool_confirmation`).

## 4. Ansätze

| Weg | Kurz | Kosten | Entscheidung |
|---|---|---|---|
| **A** | Erweiterung spricht jeden Server direkt an; Kopplung je Server mit Einmal-Code aus dem Cockpit, danach eigener eingeschränkter Schlüssel; Fernsteuerung über eine WebSocket-Verbindung zu **einem** gewählten Server | mittel (Kern + Erweiterung neu) | **gewählt (Till 29.11.)** – sauber, je Kopplung widerrufbar, passt zur selbst gepflegten Liste |
| B | ein Server als Zentrale, Rest über Föderation | geringer pro Server, aber Abhängigkeit vom Hub | verworfen: unübersichtliche Rechte, passt nicht zur eigenen Liste |
| C | ohne Schlüssel über das Login-Cookie | am schnellsten | verworfen: nicht gezielt widerrufbar, andere Erweiterungen könnten mitlesen |

## 5. Was entschieden ist (Wie)

### 5.1 Kopplung (Weg A)
- Im Cockpit (Einstellungen → „Browser koppeln“) erzeugt der Nutzer einen **Einmal-Code** (kurz gültig, z. B. 10 min).
- In der Erweiterung: Server hinzufügen = Adresse + Code. Die Erweiterung tauscht den Code gegen einen **Browser-Schlüssel**.
- Der Browser-Schlüssel ist ein **eigener Typ** (nicht der bestehende Nutzer-API-Key `hhk_`), gebunden an Nutzer + Gerätename,
  mit festen, kleinen Rechten (je Etappe festgelegt), widerrufbar, mit „zuletzt gesehen“.
- Cockpit zeigt alle gekoppelten Browser des Nutzers mit Name, gekoppelt seit, zuletzt gesehen, Knopf „Entfernen“.

### 5.2 Fernsteuerung
- Die Erweiterung baut die Verbindung **selbst** auf (WebSocket vom Browser zum Server), es braucht keine offenen Ports am Rechner.
- Fernsteuerung ist **aus**, bis Till sie in der Erweiterung einschaltet (für eine Sitzung, mit Ablaufzeit). Solange sie an ist:
  deutlich sichtbares Abzeichen am Erweiterungs-Symbol und **Not-Aus** im Popup.
- **Sperrliste** von Seiten (vorbelegt: Banken, Passwort-Manager, `chrome://`, Cockpit-Seiten von HydraHive selbst), vom Nutzer
  erweiterbar; dort liefern Lesen/Screenshot nichts.
- **Lesen:** nur der **aktive Tab** und Tabs, die der Buddy selbst geöffnet hat. Beim ersten Zugriff auf einen neuen Rechnernamen
  fragt das Popup einmal „erlauben?“ (Antwort wird gemerkt, in der Erweiterung widerrufbar). Die Tab-Liste zeigt nur Titel und
  Rechnername. **Klicken und Tippen jedes Mal mit Bestätigung im Popup** der Erweiterung (zeigt Aktion, Feld, Text; Etappe E5);
  die Entscheidung geht über den Browser-Schlüssel an den Kern.
- **Welche Läufe:** nur Läufe, die Till im Chat selbst auslöst (Herkunft `chat`). Nicht Zeitplan/Butler, nicht Zustellung von
  Spezialisten-Ergebnissen, nicht `ask_agent`, nicht Kanäle.
- **Datenschutz:** Browser-Werkzeuge sind sensibel (Stufe `privat`, `db/_mirror_levels.py`); kostenlose Notfall-Modelle (`:free`)
  sind für Läufe mit Browser-Werkzeugen gesperrt; Screenshots werden nicht dauerhaft gespeichert, nur ans Modell gegeben.
- **Verbindung:** Browser-Schlüssel nur über `https`, außer zu privaten bzw. Tailscale-Adressen (Warnhinweis in der Erweiterung).
- **Jede Aktion protokolliert** (wann, welcher Agent, welche Aktion, Seite als Rechnername – keine Inhalte).
- Seiteninhalte, die der Agent liest, werden als **Daten** gekennzeichnet („…keine Anweisungen“, wie bei
  `familie_termine_lesen`) und gekürzt.
- Fernsteuerung nur, wenn Agent = Buddy des Nutzers oder Projekt-Agent mit Schalter, der Lauf vom Besitzer kommt
  (kein `fremder-auftrag`, kein Kanal) und der Lauf nicht über `ask_agent` an einen anderen Agenten gegangen ist.

### 5.3 Etappen und Reihenfolge (Entscheidung Buddy, von Till freigestellt)
1. **E1 Grundgerüst:** Erweiterung (Manifest V3) mit selbst gepflegter Server-Liste, Kopplung, Status (erreichbar, Version),
   Server öffnen. Kern: Kopplungs-Codes, Browser-Schlüssel, Cockpit-Liste mit Widerruf.
2. **E2 Link-Transfer:** Seite / Link / markierten Text an einen gewählten Server schicken – Ziel wählbar: Buddy-Chat
   (wird **nur abgelegt**, als Daten markiert, startet **keinen Lauf**; der Buddy reagiert erst auf Tills nächste Eingabe),
   Ideen (scratchpad), Notizbuch, Tasks. Kontextmenü + Popup.
3. **E3 Fernsteuerung lesen:** Agenten-Werkzeuge für den Buddy: Tab/Fenster öffnen, Liste der Tabs, Screenshot des sichtbaren
   Tabs, Seite lesen (Text). Schalter, Sperrliste, Not-Aus, Protokoll.
4. **E4 Familie:** „Heute und morgen“ im Popup (nur wenn der Tresor im Cockpit entsperrt ist – **keine PIN-Eingabe in der Erweiterung**, Regel 3 „Entsperren nur in der Oberfläche“; eigener Kern-Endpunkt prüft den Entsperr-Zustand, sonst Hinweis), Termin aus markiertem
   Text/Seite anlegen (Vorschlag, Till bestätigt im Popup).
5. **E5 Fernsteuerung handeln:** Klicken, Tippen, Formular – jedes Mal mit Bestätigung. Schalter für Projekt-Agenten.

### 5.4 Technisch festgelegt (Bauherren-Prüfung 92e2557d, am Kern belegt)
- **Eigenes Schlüssel-Präfix** (nicht `hhk_`): `api/middleware/_resolve.py` macht aus jedem `hhk_` einen vollen Nutzer und
  `vault/gate.py:_is_api_key` lässt `hhk_` ohne PIN an Tresor-Routen. Der Browser-Schlüssel wird von `require_principal`
  standardmäßig **abgewiesen** und gilt nur für eine Erlaubnisliste eigener Routen.
- **WebSocket-Anmeldung per erster Nachricht** (ein Browser-WebSocket kann keine eigenen Header setzen; `compute_channel.py`
  nutzt Header/mTLS – nur das Token-Muster aus `compute/enrollment.py` wird übernommen).
- **Kein CORS-Eingriff:** Die Erweiterung ruft aus dem Service Worker mit `host_permissions` auf.
- **Browser-Werkzeuge** fest in `base_tools_for`/`effective_tool_names` für `is_buddy`; Projekt-Agent per Schalter beim Laufstart;
  `agents/tool_pools.py` bleibt unberührt.
- **`ask_agent` sperrt immer** (Herkunft `handoff`), auch bei gleichem Besitzer (dort ist `channel=None`,
  `agentlink/runtime_profiles.py`).
- Mehrere Browser eines Nutzers: es zählt der mit eingeschalteter Fernsteuerung, sonst keiner.
- Protokoll-Version wird beim Verbindungsaufbau ausgehandelt.
- Projekt-Agent nur, wenn Nutzer des Laufs = Besitzer des Agenten = Besitzer des Schlüssels.

### 5.5 Download der Erweiterung als ZIP (Till, 30.11.2026: „wir machen 1“)
- Im Cockpit, **Profil → Browser koppeln**, gibt es den Knopf **Erweiterung herunterladen (ZIP)**, direkt über dem Kopplungs-Code,
  mit einer Anleitung in drei Zeilen (entpacken, in Chrome unter „Erweiterungen“ den Entwicklermodus einschalten, „Entpackte
  Erweiterung laden“).
- Das ZIP wird **beim Abruf** aus dem Ordner `browser-extension/` der installierten Version gebaut (keine Datei im Repo, kein
  Build-Schritt); es passt damit immer zum installierten Kern. **Nicht** ins ZIP: `tests/`, `package.json`, versteckte Dateien.
  Das ZIP enthält keine Schlüssel und keine Servernamen.
- Nur mit Login (Sitzung oder API-Key), wie die übrigen Downloads; nie mit einem Browser-Schlüssel `hhb_`.
- Ein eigener Bereich „WKS-Tools“ ist **nicht** Teil dieser Etappe; er lohnt sich erst, wenn es mehr als einen Download gibt
  (Task d0185f5f). Der Rechner-Client des Mining-Moduls (`mining/rig/install.sh`) ist ein eigener Weg und bleibt unberührt.

## 6. Was der Umsetzung überlassen bleibt

- Ort im Repo (Vorschlag: eigenes Verzeichnis im Kern-Repo, z. B. `browser-extension/`, weil Kopplung und Werkzeuge im Kern
  liegen; nicht `extensions/` – dort liegen Server-Erweiterungen).
- Frontend-Technik der Erweiterung (schlicht, ohne schweres Framework; Optik an HydraHive angelehnt).
- Namen von Routen, Tabellen und Werkzeugen (mit Präfix, deutsch wie die übrigen Familie-Werkzeuge oder englisch wie Kern-Werkzeuge
  – einheitlich je Ort).
- Genaue Ablaufzeiten (Kopplungs-Code, Fernsteuerungs-Sitzung), Größenlimits für Screenshots und gelesenen Text.

## 7. Abnahme-Punkte

**E1**
- **B1** Server in der Erweiterung hinzufügen, umbenennen, beschreiben, sortieren, entfernen; Liste bleibt nach Browser-Neustart.
- **B2** Kopplung mit Einmal-Code: Code nur einmal und nur bis Ablauf gültig (Test mit Gegenprobe); Browser-Schlüssel ist ein
  eigener Typ mit kleinen Rechten – Test: damit sind Admin-Routen und Vault-Routen nicht erreichbar.
- **B3** Cockpit: gekoppelte Browser sehen und widerrufen; nach Widerruf 401 (Test).
- **B4** Status in der Erweiterung: erreichbar/nicht erreichbar, Version; Klick öffnet den Server.

**E2**
- **B5** Link/Text/Seite an Buddy, Ideen, Notizbuch, Tasks; Ziel-Modul fehlt → Option ausgegraut. Texte gekürzt, als Daten markiert.
  Test: „an Buddy“ startet keinen Agentenlauf (Gegenprobe).

**E3**
- **B6** Werkzeuge nur beim Buddy des Nutzers in der Liste; andere Agenten nicht (Test). Ohne Verbindung/aus: fester Hinweis.
- **B7** Fernsteuerung aus, bis eingeschaltet; Not-Aus beendet sofort; Sperrliste greift (Test mit gesperrter Seite); nicht aktiver, nicht selbst geöffneter Tab ist nicht lesbar; neue Seite verlangt
  einmalige Erlaubnis (Tests mit Gegenprobe).
- **B8** Nie aus Kanälen, nie bei `fremder-auftrag` (Regeln 4/4a/4b), nicht über `ask_agent` weitergegeben (Test je Fall mit Gegenprobe).
- **B9** Protokoll je Aktion ohne Inhalte; Seiteninhalt als Daten gekennzeichnet.
- **B9a** Nur Läufe mit Herkunft `chat` dürfen fernsteuern; Zeitplan, Zustellung, `ask_agent`, Kanal → abgelehnt (Test je Fall).
- **B9b** Browser-Werkzeuge in der Liste sensibler Werkzeuge; Lauf mit ihnen nutzt keine `:free`-Modelle; Screenshot nicht in den
  Sitzungs-Ereignissen gespeichert (Test).
- **B9c** Schlüssel über `http://` nur zu privaten/Tailscale-Adressen (Test).

**E4**
- **B10** „Heute und morgen“ nur bei im Cockpit entsperrtem Vault (keine PIN in der Erweiterung), sonst Hinweis; Termin anlegen über vorhandene Familie-API (Sichtbarkeit
  Standard „Nur Beteiligte“).

**E5**
- **B11** Klicken/Tippen nur nach Bestätigung je Aktion im Popup (Test: ohne Bestätigung nicht ausgeführt; Bestätigung nur über den
  Browser-Schlüssel des Nutzers).
- **B12** Projekt-Agent nur mit Schalter (Standard aus, nur Besitzer setzt ihn), wirkt ab dem nächsten Lauf.

**Download (§5.5)**
- **B14** Das ZIP enthält `manifest.json`, `popup.*`, `options.*`, `styles.css`, `src/` und `README.md`, aber weder `tests/` noch
  `package.json`; das entpackte `manifest.json` ist byte-gleich zu dem auf dem Server (Test). Ohne Login 401, mit
  Browser-Schlüssel `hhb_` 401, mit Login 200 `application/zip` mit Dateiname inklusive Version (Tests mit Gegenprobe).
- **B15** Im Profil: Knopf mit Anleitung; Fehler beim Herunterladen sichtbar (nicht still).

**Querschnitt**
- **B13** Sicherheits-Review je Etappe; Hilfe-Artikel (Kern) nach `ziele/hilfe-aktuell.md`.

## 8. Entscheidungen zu den Fragen der Bauherren-Prüfung (Till, 29.11.2026: „passt“)

| # | Frage | Entscheidung |
|---|---|---|
| F1 | Lesen ohne Rückfrage | aktiver Tab + selbst geöffnete Tabs, einmalige Erlaubnis je neuem Rechnernamen, Sperrliste zusätzlich (§5.2) |
| F2 | „An Buddy schicken“ | nur ablegen, kein Lauf (E2) |
| F3 | Welche Läufe | nur Herkunft `chat` (§5.2) |
| F4 | Bestätigung Klicken/Tippen | im Popup der Erweiterung (E5) |
| F5 | Familie | keine PIN in der Erweiterung, nur bei im Cockpit entsperrtem Tresor (E4) |
| F6 | Datenschutz | Stufe `privat`, `:free`-Modelle gesperrt, Screenshots nicht gespeichert (§5.2) |
| F7 | `http://` | nur private/Tailscale-Adressen (§5.2) |
| F8 | Verteilung | entpackt, Updates von Hand, feste Erweiterungs-ID über `key` im Manifest |
