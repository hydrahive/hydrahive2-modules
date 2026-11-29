# Zieldokument: Review 29.11.2026 – Welle 1 (Quick Wins + Absicherung)

Basis: Tills Review „HydraHive 2 – Review: Code, UI, Konfiguration“ (29.11.2026, core@ee053be8, mods@91dfeca),
**Abschnitt 10 (Korrekturen/Zusatzfunde) gilt vor allen anderen Abschnitten.** Gegenprüfung: Buddy, Messwerte aus
`vite build` mit Sourcemap, pytest (7.313 passed als Nicht-root), radon, ruff.

## Tills Ziel (seine Worte, sinngemäß)
Erst absichern, dann aufräumen. Der Core-CI-Job, der die Modul-Tests mitlaufen lässt, kommt zuerst. Er ist billig und
sichert alles danach ab, gerade die Bundle-Arbeit, die Dinge anfasst, die Module von außen importieren.
Danach Quick Wins: Bundle, Leichen, Fehlercodes, Erststart/AgentLink, Testabhängigkeiten.

## Regeln
- **Eine Etappe = ein PR.** Reihenfolge: **A zuerst gemergt**, danach B–G (untereinander unabhängig).
- Fertig heißt: jeder Abnahme-Punkt der Etappe ✅ mit Beleg (CI-Link, Messwert, Testname, Screenshot).
  Grüne lokale Tests allein reichen nicht.
- Merge und Deploy nur nach Tills OK. Arbeiten in Worktrees, nicht im Hauptcheckout.
- Nichts aus dem Review ohne eigene Prüfung am Code übernehmen (das Review hatte Fehler, siehe Abschnitt 10).

## Etappe A – Core-CI testet Module mit (+ Bundle-Budget)
**Stand 29.11.2026: erledigt, PR hydrahive2.0#820 gemergt (9626a944). Belege A1–A4 im PR.**
Heute: Das Modul-Repo testet gegen Core-`main` (`module-tests.yml`), aber ein Core-PR testet keine Module. Brüche
fallen erst nach dem Merge auf. Der Frontend-Job des Kerns macht kein `vite build`.
- **A1** Ein Core-PR-Workflow testet alle Module aus `hydrahive2-modules@main` gegen den **PR-Stand** des Kerns:
  pytest + ruff + vitest + tsc, gleiche Logik wie `module-tests.yml` (Abhängigkeiten, deps-Symlinks, requirements).
  Beleg: grüner Lauf.
- **A2** Gegenprobe: Ein Wegwerf-Branch bricht absichtlich einen Core-Pfad, den Module nutzen (z. B.
  `projects._paths`). Die Modul-Jobs werden rot. Beleg: roter Lauf, Branch danach gelöscht.
- **A3** Trigger und Laufzeit sind begründet (z. B. nur bei Änderungen an `core/src`, `frontend/src`).
- **A4** Der Frontend-Job baut `vite build` und prüft ein Budget: Summe gzip aller Chunks, die `index.html` beim Start
  lädt. Startwert = heutiger Wert (gemessen 1,58 MB gzip) plus kleiner Puffer, es darf nicht schlechter werden.

## Etappe B – Start-Bundle verkleinern
Gemessen (vite build + Sourcemap): Start = 5,67 MB roh / **1,58 MB gzip**. Ursachen:
`manualChunks` matcht `node_modules/react*` → three (4,2 MB Quelle), refractor und Markdown landen in `vendor-react`.
Alle Seiten in `App.tsx` werden direkt importiert. Das `lazy()` im Settings-Hub ist wirkungslos, weil `App.tsx`
dieselben Seiten direkt importiert. `shared/module-icon.ts` macht `import * as Icons` (lucide komplett, 162 kB gzip).
`i18n/index.ts` lädt alle Locales beider Sprachen (≈96 kB gzip). Die d3-Regel zieht das d3 des 3D-Graphen in
`vendor-charts`. noVNC, jszip, epubjs und xterm stecken im Haupt-Chunk.
- **B1** Start-JS nach gleicher Messmethode **≤ 0,8 MB gzip** (vorher/nachher belegen). Budget aus A4 auf den neuen
  Wert senken.
- **B2** **Kein Icon, das ein Modul nutzt, geht verloren.** Achtung: Eine Liste nur aus `icon` in den Manifesten
  reicht NICHT. `blueprint` löst über `moduleIcon()` 20 weitere Namen aus `palette-data.ts` auf (Layout, Square, Menu,
  MousePointerClick …). Die Blueprint-Tests mocken `@/shared/module-icon`, die Modul-CI merkt das also nicht.
  Lösung frei (z. B. lucide `DynamicIcon`/`dynamicIconImports` lazy oder eine generierte Liste aus Manifesten plus
  Modul-Deklaration). Pflicht: ein Test ohne Mock, der alle von Modulen genutzten Namen gegen den Resolver prüft.
  Nebenbefund: `opentor` nutzt `ShieldSearch`, das es in lucide 1.11 nicht gibt (fällt heute still auf Boxes) →
  im Modul-Repo korrigieren.
- **B3** Module, die Core-Frontend-Interna importieren (32 `@/…`-Pfade, u. a. CockpitShell, CockpitTopbar,
  AdminDialog, ChatPane), laufen weiter. Beleg: Modul-CI aus A grün.
- **B4** Browser-Durchklick der Haupt-Cockpits und der Seiten aus `App.tsx` ohne Konsolenfehler, inkl. Sprachwechsel
  de↔en (wegen lazy Locales). Beleg: Protokoll/Screenshots.
- **B5** Die Aussage zum Code-Splitting in `docs/ARCHITECTURE(.de).md` stimmt danach.

## Etappe C – Leichen entfernen
- **C1** Diese 26 Dateien (1.652 Zeilen) löschen, gegen Core + Modul-Repo erneut prüfen:
  `App.css`, `shared/AvatarMenu.tsx`, `shared/BentoMenu.tsx`, `features/cockpit/{CockpitAppsMenu,
  CockpitPlaceholderPage,MediaAgentPopup,MediaPromptOverlay,MediaReferenceOverlay,MediaScreenplayOverlay,
  MediaTimelineOverlay}.tsx`, `features/cockpit/media/{MediaAssetPicker.tsx,MediaIdeaOverlay.tsx,MediaShotEditor.tsx,
  mediaWorkspaceNavigation.ts,shotUpdates.ts}`, `features/chat/_Thread.tsx`, `features/projects/_FilesTab.tsx`,
  `features/cockpit/project/ProjectFilesPanel.tsx`, `features/buddy/_BuddyExtensionsPanel.tsx`,
  `features/users/UserList.tsx`, `features/system/StatCard.tsx`, `features/settings/tabs/{ConnectionTabs,
  SystemTabs}.tsx`, `features/llm/LessonsModelSelect.tsx`.
  **Nicht** `features/research/{ResearchApisView.tsx,api.ts}`: Die werden in Welle 3 eingehängt.
- **C2** Direkte npm-Abhängigkeiten entfernen: `d3`, `three`, `@types/three`, `@types/d3`, `class-variance-authority`,
  `@assistant-ui/react-markdown`. Hinweis: three und d3 bleiben transitiv über `3d-force-graph`. tiptap und recharts
  bleiben (von Modulen genutzt).
- **C3** `core/modules/{ai-security,example,patientenakte}` und beide `tk_ega_to_fhir.py` (Repo-Root +
  `modules/`) löschen. `core/modules/tasks` → Etappe D.
- **C4** build, tsc, vitest, Modul-CI grün.

## Etappe D – tasks-Notfallkopie aus dem Modul-Repo
Heute repariert `modules/loader.py::ensure_required_bundled_modules` ein kaputtes `tasks`-Verzeichnis aus
`core/modules/tasks` (1.0.0, 20 Dateien). Im Hub liegt 1.6.0 (53 Dateien). Tills Entscheidung: nicht streichen, sonst
404 im Cockpit. Aber keine veraltete Kopie mehr.
- **D1** Die Quelle der Notfallkopie ist das Modul-Repo. Install und Update legen den aktuellen Stand außerhalb des
  Git-Checkouts ab (Ort frei, z. B. unter dem Datenverzeichnis; der vorhandene Hub-Cache `settings.module_hub_cache`
  kann Quelle sein). `core/modules/tasks` verschwindet aus Git.
- **D2** Test: Ein leeres bzw. manifestloses `modules/tasks` wird repariert, mit der aktuellen Version (heute 1.6.0),
  nicht 1.0.0. Die Reparatur loggt die eingespielte Version.
- **D3** Ohne Netz funktioniert die Reparatur weiter, sobald einmal installiert/aktualisiert wurde.
- **D4** Linux (`update.sh`) und macOS (`update-mac.sh`) sind beide abgedeckt.

## Etappe E – Fehlercodes einheitlich
- **E1** Alle 45 `HTTPException(detail="text")` im Kern (workspace 15, teamchat 10, prompt_archive 6, federation 6,
  whatsapp_incoming 4, research_apis 2, analytics 2) und die 20 `detail=str(exc)` (14 in teamchat) auf `coded()`
  umstellen. Interner Fehlertext kommt ins Log, nicht roh an den Client.
- **E2** de+en-Übersetzungen für alle neuen Codes, der Locale-Sync-Test ist grün.
- **E3** Guard-Test (oder ruff-Regel): Ein neues `HTTPException(detail=<str>)` im Kern schlägt fehl.
- **E4** Vorher prüfen, ob Core- oder Modul-Frontends auf die alten Text-Details reagieren (z. B.
  `teamchat_not_configured`), und mitziehen. Beleg: Modul-CI grün. Die 18 Text-Details in Modulen sind nicht Teil
  dieser Etappe.

## Etappe F – Erststart: Banner + AgentLink
- **F1** Das Banner „Neue Freigaben nach dem Update“ erscheint auf einer frischen Installation nicht.
  Ursache: `access/bootstrap.apply_defaults()` kennt keinen Erststart, auf leerer DB gilt jede admin_only-Funktion
  als neu. Nach einem echten Update mit neuer admin_only-Funktion erscheint es weiter. Tests für beide Fälle.
- **F2** Port 9000 bleibt (Pflichtbestandteil laut `settings/_services.py`). Die AgentLink-Anzeige hat drei Zustände
  (Tills Definition):
  „nicht installiert“ = Verbindung abgewiesen (ECONNREFUSED) **und** kein Dienst eingerichtet;
  „getrennt“ = installiert, antwortet aber nicht;
  „Fehler“ = alles andere.
  Achtung bei „Dienst eingerichtet“: Linux schreibt ein systemd-Drop-in mit `HH_AGENTLINK_URL`
  (`installer/modules/75-agentlink.sh`). **macOS setzt keine Env** und nutzt den Default (`modules-mac/75-agentlink.sh`).
  Eine reine Env-Prüfung ist dort falsch. Ein möglicher gemeinsamer Anker: `HL_DIR` (Default `/opt/hydralink`) auf
  beiden Plattformen. Erkennung mit Tests für beide Plattformen.
- **F3** Bei „nicht installiert“ loggt der Reconnect nach wenigen Versuchen nur noch auf debug
  (`agentlink/_ws_listener.py`, heute warning bei jedem Versuch). Der Backoff bleibt. Test.
- **F4** `installer/templates/env.example`: 7700 → 9000.
- **F5** Die UI zeigt „nicht installiert“ neutral, nicht rot. Beleg: Screenshot auf einem System ohne AgentLink.

## Etappe G – Testabhängigkeiten
- **G1** `pytest-xdist` und `pytest-asyncio` nach `[project.optional-dependencies] dev`. **`pytest` bleibt Laufzeit**:
  `harness_bench/tasks.py` startet `python -m pytest` im Betrieb. Das als Kommentar in `pyproject.toml` festhalten.
- **G2** Überall, wo Tests laufen, kommen die dev-Extras dazu: Core-CI (beide Python-Jobs) und der neue Job aus A.
  Prüfen, ob `module-tests.yml` und `hydralabor/backend/provision.py` betroffen sind.
- **G3** Ein Update einer bestehenden Installation (`pip install -e core` ohne Extras) läuft durch, und der Dienst
  startet. Beleg.

## Nicht Teil von Welle 1
Navigation/Overlays (Welle 2), verwaiste Routen und `/api/auth/me` (Welle 3, auth/me bleibt), SDK und Modul-Settings
(Welle 4).
