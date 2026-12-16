-- 3D-Werkstatt, Etappe 1 (P5): zuletzt an die Vitrine gemeldeter Zustand je Drucker (Zustand, Auftrag, offene
-- Fehlercodes als JSON). Damit meldet der Poller jeden Übergang genau einmal -- auch über einen Neustart hinweg.
ALTER TABLE module_bild3d_printers ADD COLUMN notified_json TEXT;
