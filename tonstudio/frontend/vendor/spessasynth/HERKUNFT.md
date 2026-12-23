# Mitgelieferte Klang-Bibliothek SpessaSynth

Feste Kopie aus den npm-Paketen, damit das Tonstudio ohne Internet und ohne neue Abhängigkeit im Kern läuft.

| Ordner | Paket | Version | Lizenz |
|---|---|---|---|
| `lib/` | `spessasynth_lib` | 4.4.13 | Apache-2.0 |
| `core/` | `spessasynth_core` | 4.4.16 | Apache-2.0 |
| `stb-vorbis/` | `stb-vorbis` | 0.0.8 | Apache-2.0 |
| `fflate/` | `fflate` | 0.8.3 | MIT |

`stb-vorbis` (entpackt SF3-Klänge) und `fflate` sind Abhängigkeiten von `spessasynth_core`. Die Lizenz liegt je
Ordner als `LICENSE` daneben. Der Worklet `lib/spessasynth_processor.min.js` enthält alle vier schon fertig gebündelt.

**Einzige Änderung (Hinweis nach Apache-2.0 §4b):** Die Importe der Paketnamen zeigen auf die Datei daneben.
Betroffen sind `lib/index.js`, `lib/index.d.ts` und `core/index.js`. `MANIFEST.json` nennt unter `changed` je Datei
die ersetzten Importe und die SHA-256 des Originals, `tests/test_vendor.py` rechnet das zurück.

Quellkarten (`.map`) fehlen absichtlich. `MANIFEST.json` listet jede Datei mit SHA-256.
Nicht von Hand ändern: Eine neue Version heißt, alle Dateien und `MANIFEST.json` neu zu erzeugen.
