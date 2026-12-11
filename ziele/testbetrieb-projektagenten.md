# Zieldokument: Projekt-Agenten arbeiten selbst mit Testcontainern und Testseite

> **Status:** FREIGEGEBEN (Till, 11.12.2026: „alles machen, dass ich arbeiten kann, ich hab schon Tage verloren“)
> **Repo:** hydrahive2 (Kern). **Global** für alle Installationen, Nutzer und Projekte, nichts nur für Tills Server.
> **Auslöser:** Entwicklungsbericht LuckyDevs 11.12.2026 (16 Befunde, Stand d386de62), Task 46f46345.
> **Verwandt:** `ziele/projekt-testumgebung.md` (E1 gebaut: Port, Durchreiche :8445, Knopf), `ziele/agenten-sofortschutz.md`,
> `docs/specs/projekt-container-ausfuehrung.md`, Kommentar „Ziel agent-ziel-zugriff 05.12.“ in `_shell_guard.py`.

## 1. Entscheidungen Till (11.12.)
- **Vorschau-Zugang:** pro Server einstellbar. Standard „privat“ (LAN + Tailscale, wie heute), wahlweise „öffentlich“
  (jede Adresse, weiter nur mit Ticket + Cookie). Admin-Einstellung, kein Handeditieren von nginx.
- **Docker:** `docker exec` für **zugewiesene** Docker-Container genauso erlauben wie `incus exec`.
  Voraussetzung (Buddy-Befund): Das Container-Inventar kennt heute **nur incus**. Ohne Inventareintrag gibt es keine
  „zugewiesenen“ Docker-Container. Also erst Inventar, dann Sperre (Etappe E5), niemals „docker exec überall“.
- **Umfang:** alles, nach Nutzen gereiht.

## 2. Am Code belegt (Buddy, main d386de62, `check_text` am echten Code ausgeführt)
- **Widerspruch Beschreibung/Laufzeit (HH-02):** `tools/shell.py` `_DESCRIPTION` sagt pauschal „Container-exec gesperrt“.
  `_shell_guard._exec_reason` erlaubt `incus|lxc exec <name> -- …` in lokale, ungeschützte, dem Projekt zugewiesene
  Container, innen auch Installieren (`inside=True`). Agenten glauben der Beschreibung und versuchen es nicht.
- **SICHERHEITSLOCH (neu):** Für Projekt-Agenten liefert `check_text` **ERLAUBT** bei
  `incus launch … -c security.privileged=true`, `incus config set <fremd> security.privileged true`,
  `incus config device add <fremd> r disk source=/ path=/h`, `incus file push … <fremder-container>/…`, `docker cp`.
  Der Dienst-Benutzer ist in `incus-admin` (projekt-testumgebung.md §1): Das ist root auf dem Server. Die exec-Sperre ist
  damit wirkungslos.
- **Status (HH-04):** `preview_port.running()` = nur TCP-Connect.
- **Cookies (HH-10):** nginx :8445 setzt `Cookie ""` und blendet `Set-Cookie` aus. Apps mit Login gehen dort nie (gewollt
  für die Designvorschau).
- **403 (wahrscheinlich, nicht am Klick belegt):** `installer/lib/nginx-project-preview.sh` erlaubt nur `HH_PREVIEW_HOME_NETS`
  (privat/Tailscale), sonst `deny all` = 403; Ticketfehler liefern 401. `access_log off` → keine Diagnose. 20-s-Cache.
- **Hinweis VPS hinter Cloudflare:** Cloudflare leitet per Proxy nur 80/8080/8880/2052/2082/2086/2095 (HTTP) und
  443/2053/2083/2087/2096/8443 (HTTPS) weiter (developers.cloudflare.com/fundamentals/reference/network-ports, abgerufen
  11.12.2026). 8445 ist nicht dabei. Port der Durchreiche muss einstellbar sein, Oberfläche muss das erklären.

## 3. Regeln
- Sicherheit: Was den Server schützt, bleibt (fremde Rechner, Geheimnisse, sudo auf dem Host, Rechte-Ausweitung über
  incus/docker). Lockerung nur zielgebunden: zugewiesener, lokaler, ungeschützter, **unprivilegierter** Container.
- **Eine** Quelle der Wahrheit für Rechte: Werkzeugbeschreibung, Katalog, Oberfläche und Laufzeit lesen dieselbe Funktion.
- fail-closed; Tests für beide Richtungen (erlaubt UND gesperrt, Gegenprobe rot).
- Deutsche Meldungen, die sagen, was der Nutzer/Agent jetzt tun kann. Hilfe-Artikel (Kern) nachziehen.
- „Fertig“ erst mit Nachweis am laufenden System (echter Agentenlauf / echter Browser), nicht nur CI grün.

## 4. Stand und Plan (überarbeitet 11.12.2026 abends, nach E1/E2)

### 4.0 Leitregel gegen das Chaos der letzten Tage
1. **Ein Agent, ein Weg.** Für alles am Testcontainer gibt es GENAU EINEN erlaubten Weg, und Werkzeugbeschreibung,
   `projekt_rechte`, Oberfläche und Laufzeit sagen dasselbe (eine Quelle im Code, Test prüft das).
2. **Kein Agentenwechsel als Umweg.** Der Projekt-Agent kann alles am zugewiesenen Testcontainer selbst. Fehlt etwas,
   sagt `projekt_rechte` den Grund und wer es freigibt. Der Agent meldet einen Blocker und sucht keinen Trick, und er
   gibt nicht an Buddy oder andere Agenten ab, um eine Sperre zu umgehen.
3. **Kein Rückschritt.** Jede Etappe hat eine Abnahme „was vorher ging, geht danach weiter“ (Regressionsliste §4.5).
   Eine neue Sperre kommt nur zusammen mit dem neuen erlaubten Weg, nie davor.
4. **Fertig heißt live geprüft:** ein echter Projekt-Agenten-Lauf auf .2 und auf dem VPS, nicht nur CI.
5. **Aufträge klein schneiden:** pro Auftrag eine Datei oder ein Thema mit Punktliste. Der Buddy sichert nach jedem
   Abbruch selbst und prüft jeden Stand (Lehre 11.12.: Spezialist hat zweimal Vorgaben übergangen).

### 4.1 Erledigt
- **E1** (PR hydrahive2.0#903): incus-Allowlist am zugewiesenen Container (`exec` inkl. Installieren, `file push|pull`,
  `info`, `start|stop|restart`, `config show`, nacktes `list`), genau ein Ziel je Befehl. Gesperrt sind `launch`,
  `init`, `copy`, `delete`, `config set|device|…`, `profile`, `storage`, `network`, `docker exec|cp`. Live-Prüfung
  des Containers: Host-Geräte und `raw.*` sind immer gesperrt, Portfreigaben (proxy mit nat) erlaubt. **Privilegierte
  Container nur mit Admin-Freigabe** (Variante C, `containers.agent_privileged_ok`, fällt bei Zuweisungsänderung weg).
  Werkzeugbeschreibung aus derselben Regel, lesendes Werkzeug `projekt_rechte` (Grundausstattung). Security-Review
  9a89936e: B2–B4 behoben, B1/B5/B6 → E7.
- **E2** (PR hydrahive2.0#904): Testseite. Netzprüfung live im Backend, Schalter „Testseite öffentlich zugänglich“
  (wirkt sofort), erklärende Seiten je Grund statt 403, Cache 5 s je Cookie und Adresse, datensparsames Log,
  getrennter Status (Dienst antwortet / Browserzugang).

### 4.2 Sofort nach dem Merge: Live-Abnahme E1/E2 (Buddy, 1 Sitzung)
Auf .2 mit dem echten Projekt-Agenten von „Hydrahive DEV“ und Container `test26` (privilegiert):
1. `projekt_rechte` aufrufen → `test26` gesperrt, Grund „privilegiert“, Weg genannt.
2. Till (Admin) gibt `test26` frei → im **selben Chat** nächster Aufruf: erlaubt.
3. Agent: `incus exec test26 -- apt-get install -y nginx`, `incus file push`, Webdienst starten, `incus stop/start`.
4. Gegenprobe: `incus launch …`, `incus exec <fremd> …`, `incus stop test26 hydratest` → gesperrt mit klarem Text.
5. Freigabe entziehen → nächster Aufruf gesperrt.
6. Testseite auf dem VPS: `update.sh`, Schalter an, Port 8445 in der Firewall → Klick aus fremdem Netz öffnet die
   Seite; Schalter aus → Seite „Netz nicht zugelassen“.
Ergebnis kommt als Protokoll in diesen Abschnitt. Erst danach beginnt E3.

### 4.3 Nächste Etappen (Reihenfolge nach Nutzen)
| Etappe | Inhalt | Ergebnis für Till | Größe |
|---|---|---|---|
| **E3 Testinstallation mit Login** | Zweiter Zugangstyp neben der cookiefreien Designvorschau: registrierte Testinstallation (Container-Port → eigener Port oder Subdomain), App-Cookies gehen durch, HydraHive-Cookies nie. Oberfläche zeigt „Designvorschau“ und „Testinstallation“ getrennt mit Link und Status. | PHP-/Node-Apps mit Anmeldung im Browser testbar | 2–3 Aufträge |
| **E4 Deploy-Werkzeug** | Werkzeug `container_deploy` (statt Shell): Artefakt mit Prüfsumme übertragen → `releases/<sha>` → prüfen → Symlink `current` umschalten → Gesundheitsprüfung → bei Fehler zurück. `container_logs` (begrenzt), `container_status` (aktiver SHA vom Ziel). Audit. | „Version 2 aufspielen“ ohne Admin, mit Rückweg | 3–4 Aufträge |
| **E5 Inventar** | Vorhandene incus-Container übernehmen (Abgleich + bestätigte Übernahme, Ticket #2). Optional: Docker-Container ins Inventar und `docker exec` für zugewiesene. Dazu „Container auf unprivilegiert umziehen“ als geführter Ablauf (neuer Container, Daten kopieren, Zuweisung umhängen). | Kein Neubauen mehr, privilegierte Altlasten loswerden | 2–3 Aufträge |
| **E6 Git** | `git` und `gh` nutzen denselben Projekt-Zugang (Credential-Helper statt Token in URL). | Kein „could not read Username“ mehr | 1 Auftrag |
| **E7 Eigener Linux-Benutzer für Agenten** | Agenten-Befehle laufen als eigener Benutzer ohne `incus-admin`/`disk`. Container-Aktionen nur noch über die Werkzeuge aus E4 (`container_exec`, `container_file`, `container_power`). Schließt Review-Befunde B1 (eval/Socket/`/dev/sda`), B5, B6. **Erst wenn E4 live ist** – sonst Rückschritt. | Sicherheitsloch wirklich zu, Arbeiten gleich | 4–6 Aufträge |

### 4.4 Was der Agent je Etappe können muss (Abnahme „100 %“)
- Nach E1/E2: im freigegebenen Testcontainer installieren, Dateien übertragen, Dienste starten/stoppen, Testseite
  starten; `projekt_rechte` erklärt jede Sperre.
- Nach E3: zusätzlich App mit Login im Browser testbar machen.
- Nach E4: zwei Versionen nacheinander ausrollen, Logs lesen, zurückrollen – ohne Admin, ohne Agentenwechsel.
- Nach E7: alles Obige unverändert, nur über Werkzeuge statt `incus` in der Shell.

### 4.5 Regressionsliste (vor jedem Merge prüfen, wächst mit)
- `incus exec <zugewiesen> -- apt-get install …` erlaubt (bei privilegiert nur mit Freigabe).
- `incus file push|pull` am zugewiesenen Container erlaubt.
- `npm ci`, `.venv/bin/pip install`, `uv sync`, `python3 -m http.server $HH_PREVIEW_PORT` im Projekt erlaubt.
- `git push/pull` mit Projekt-Token erlaubt.
- Testseite öffnen aus Heimnetz/Tailscale (privat) und von überall (öffentlich).
- Buddy/Master: keine dieser Sperren.

## 5. Abnahme-Punkte
| # | Prüfung |
|---|---|
| T01 | Sicherheitsloch zu: `incus launch -c security.privileged=true`, `incus config set/device add` (auch fremd), `incus file push` in fremde Container, `docker cp` für Projekt-Agenten gesperrt; Tests rot vor Fix, grün danach |
| T02 | Zugewiesener, unprivilegierter Container: `incus exec <ct> -- apt-get install …`, `incus file push`, `start/stop/info` erlaubt; privilegierter oder geschützter oder fremder Container gesperrt (Tests beide Richtungen) |
| T03 | Werkzeugbeschreibung und Katalog nennen dieselbe Regel wie die Laufzeit (Test, der beide aus derselben Quelle prüft) |
| T04 | Lesendes Rechte-Werkzeug: echter Projekt-Agenten-Lauf zeigt zugewiesenen Container + erlaubte Aktionen; nach Entzug der Zuweisung im selben Chat beim nächsten Aufruf weg und Befehl gesperrt |
| T05 | Echter Lauf: Projekt-Agent installiert im zugewiesenen Testcontainer ein Paket und startet dort einen Webdienst, ohne dass ein Mensch eingreift |
| T06 | Testseite: Admin-Einstellung privat/öffentlich + Port wirkt nach Speichern (nginx neu erzeugt, `nginx -t`), auch nach `update.sh` |
| T07 | Aus nicht zugelassenem Netz erscheint eine erklärende Seite statt nacktem 403; abgelaufenes Ticket, fehlender Projektzugriff und gestoppter Dienst sind unterscheidbar (Tests + Live-Probe per curl) |
| T08 | Status trennt „Dienst antwortet“ von „Browserzugang möglich“; Oberfläche zeigt beide |
| T09 | Testinstallation mit Login: App setzt/erhält eigenes Cookie, Anmeldung + Abmeldung gehen; HydraHive-Cookies kommen nicht bei der App an (Test + Live) |
| T10 | Deploy-Werkzeug: zwei Revisionen nacheinander auf denselben Testcontainer, aktiver SHA vom Ziel gelesen; fehlgeschlagene Prüfung schaltet nicht um; Rückrollen stellt alten Stand her |
| T11 | Vorhandenen incus-Container übernehmen: zweimal → ein Eintrag; Container unverändert; fremde/geschützte abgelehnt |
| T12 | Docker-Container ins Inventar + zuweisen; danach `docker exec` nur für diesen erlaubt, für andere gesperrt |
| T13 | `git push/pull` und `gh` funktionieren im Projekt mit demselben Zugang, kein Token in Ausgabe/URL |
| T15 | Live-Abnahme §4.2 auf .2 und VPS protokolliert (echter Projekt-Agent, Freigabe an/aus im selben Chat) |
| T16 | Eigener Agenten-Benutzer (E7): `eval`/`curl --unix-socket`/`dd /dev/sda` scheitern am Betriebssystem, alle Punkte aus §4.5 gehen weiter |
| T14 | Hilfe-Artikel (de) beschreibt Rechte-Werkzeug, Testseite (privat/öffentlich), Testinstallation, Deploy – gegen Code geprüft |
