# Fehlertexte der Bambu-Drucker (HMS / print_error), deutsch

`hms_de.json.gz` stammt unverändert aus **greghesp/ha-bambulab**
(`custom_components/bambu_lab/pybambu/hms_error_text/hms_de.json.gz`, Commit `b9dec343733da22eb3f4c82582781021917ff20e`
vom 26.11.2026, geholt am 16.12.2026). Lizenz: **MIT**, Text in `LICENSE.ha-bambulab`.
Die Texte stammen ursprünglich aus dem Bambu-Lab-Wiki und wurden über ha-bambulab (MIT) bezogen.
SHA-256: `eb915bc6611857a819f8734cce184c1a05ae0b3a3d6969cf439f4e796e43a387`.

Aufbau: `{"device_error": {"0300400C": {"Text": [Modelle]}}, "device_hms": {"0300010000010001": {...}}}`.
Eine leere Modell-Liste heißt „gilt für alle“, sonst gilt der Text nur für die genannten Modelle (z. B. `H3C`).
Die Auswahl-Logik in `../hms.py` folgt `pybambu/utils.py` `_get_error_text` (selbst geschrieben, nicht kopiert).
Neue Fassung: Datei ersetzen, Commit und SHA-256 hier nachtragen.
