# Mitgelieferte Bibliothek OpenSheetMusicDisplay

Zeichnet MusicXML als Notenblatt. Feste Kopie aus dem npm-Paket `opensheetmusicdisplay` 3.0.0 (BSD-3-Clause, PhonicScore), damit das
Tonstudio ohne Internet und ohne neue Abhängigkeit im Kern läuft. `opensheetmusicdisplay.min.js` ist unverändert die Datei aus
`build/`. Die mitgelieferten Typen (rund 300 Dateien) fehlen hier, das Studio beschreibt die wenigen benutzten Teile selbst.

In der Datei stecken weitere Pakete, ihre Lizenztexte liegen unter `licenses/`: VexFlow 1.2.93, JSZip (hier nach MIT benutzt) mit pako, lie,
immediate und setimmediate, typescript-collections und loglevel. Bei VexFlow und JSZip steht die Version im Paket von OSMD fest, bei
den übrigen ist es die passende neueste, aus der der Lizenztext stammt.

`MANIFEST.json` listet jede Datei mit SHA-256. Nicht von Hand ändern.
