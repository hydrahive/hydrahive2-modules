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

## 4. Etappen
- **E1 Rechte + Sicherheitsloch:** incus-Befehle für Projekt-Agenten/Spezialisten nach Allowlist statt Denylist:
  erlaubt nur `exec`, `file push|pull`, `info`, `list`, `start|stop|restart`, `config show` am **zugewiesenen** Container;
  `launch/init/copy/config set|device|profile|storage|network` u. ä. gesperrt (Anlegen läuft über die Oberfläche). Ziel-
  container zusätzlich prüfen: nicht `security.privileged=true`, kein Host-Disk-Gerät. `docker cp` wie `docker exec`.
  Werkzeugbeschreibung aus derselben Regel erzeugen. Neues lesendes Werkzeug (z. B. `projekt_rechte`), das für den
  laufenden Agenten sagt: zugewiesene Ziele, erlaubte Aktionen je Ziel, Ausführungsort (Host/Container), was fehlt und warum.
  Rechteentzug greift beim nächsten Aufruf (keine Caches über den Aufruf hinaus).
- **E2 Testseite / 403:** Admin-Einstellung Zugang „privat|öffentlich“ + Port (Standard 8445) → nginx-Konfig wird
  vom Kern erzeugt (Installer/update.sh/Einstellung). Statt nacktem 403 eine Seite „Netz nicht zugelassen: Testseite ist
  auf privat gestellt, Zugang über Heimnetz/Tailscale oder Admin stellt auf öffentlich“. Fehlerarten unterscheidbar: Netz,
  Projektzugriff, Ticket/Sitzung abgelaufen, Testdienst antwortet nicht. Status getrennt: „Dienst antwortet“ vs.
  „Browserzugang möglich“ (Netzmodus + Adresse des Nutzers). Access-Log datensparsam (ohne Query/Cookies) mit Vorgangs-ID.
  Auth-Cache: Widerruf sofort oder Frist anzeigen. Öffentlich-Modus: Security-Review (Cookies trennen nicht nach Port!).
- **E3 Testinstallation mit Login:** zusätzlich zur cookiefreien Designvorschau ein registrierter Testzugang (eigener
  Hostname/Subdomain bzw. eigener Port mit eigener Zugriffskontrolle), der App-Cookies durchlässt, HydraHive-Cookies nie.
  Oberfläche zeigt beide getrennt mit Link + Status.
- **E4 Deploy-Weg:** zielgebundenes Werkzeug für den zugewiesenen Container: Artefakt (Prüfsumme) übertragen, Release
  stagen, aktivieren, prüfen, zurückrollen (Release-Verzeichnisse + Symlink), Dienst-Status + begrenzte Logs. Audit
  (Akteur, Projekt, Ziel, Aktion, SHA, Ergebnis). Zweites Deploy ohne neue Freigabe.
- **E5 Inventar:** vorhandene incus-Container übernehmen (lesender Abgleich + bestätigte Übernahme, Ticket #2);
  Docker-Container ins Inventar aufnehmen und zuweisen; danach `docker exec|cp` für zugewiesene Docker-Container.
- **E6 Git:** `git` und `gh` nutzen dieselben Projekt-Zugangsdaten (Credential-Helper, keine Tokens in URLs/Ausgaben).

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
| T14 | Hilfe-Artikel (de) beschreibt Rechte-Werkzeug, Testseite (privat/öffentlich), Testinstallation, Deploy – gegen Code geprüft |
