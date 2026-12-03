-- 3D-Werkstatt, Etappe S4a: lokal angebundene Drucker (Bambu Lab). Jeder Drucker gehört einem Nutzer (feste ID).
-- Der Zugangscode steht NICHT hier, sondern im Kern-Credential-Store (hydrahive.credentials.store, Name
-- bild3d_printer_<id>) -- diese Tabelle enthält nur die Verwaltung und den zuletzt gesehenen Status.
CREATE TABLE IF NOT EXISTS module_bild3d_printers (
    id              TEXT PRIMARY KEY,
    owner           TEXT NOT NULL,
    owner_username  TEXT NOT NULL,
    name            TEXT NOT NULL,
    host            TEXT NOT NULL,
    serial          TEXT NOT NULL,
    model           TEXT NOT NULL DEFAULT '',
    cert_fingerprint TEXT,
    created_at      REAL NOT NULL,
    updated_at      REAL NOT NULL,
    last_status_json TEXT,
    last_seen_at    REAL
);

CREATE INDEX IF NOT EXISTS idx_module_bild3d_printers_owner ON module_bild3d_printers (owner, created_at DESC);
