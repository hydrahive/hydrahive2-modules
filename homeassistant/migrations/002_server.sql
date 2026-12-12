-- Home-Assistant-Server (vom Modul bereitgestellte HAOS-VM). Genau eine Zeile (id=1).
-- Zugangsdaten (Admin-Passwort, Langzeit-Token) liegen nur verschluesselt hier
-- (AES-GCM, Master-Key des Kerns) — nie im Klartext, nie im Repo, nie im Log.
-- Additiv und IF NOT EXISTS; Daten bleiben bei Deinstallation erhalten.
CREATE TABLE IF NOT EXISTS module_homeassistant_server (
    id            INTEGER PRIMARY KEY CHECK (id = 1),
    owner         TEXT    NOT NULL,
    vm_id         TEXT,
    status        TEXT    NOT NULL DEFAULT 'idle',
    progress      INTEGER NOT NULL DEFAULT 0,       -- 0..100 des aktuellen Schritts
    detail        TEXT,                              -- JSON: z.B. {"preflight": [...]}
    error_code    TEXT,
    error_params  TEXT,                              -- JSON
    haos_version  TEXT,
    ha_version    TEXT,
    mac           TEXT,
    ip            TEXT,
    port          INTEGER NOT NULL DEFAULT 80,    -- Port, auf dem HA antwortet (80 oder 8123)
    admin_user    TEXT,
    admin_pw_enc  TEXT,
    token_enc     TEXT,
    want_running  INTEGER NOT NULL DEFAULT 1,        -- 0 = vom Nutzer gestoppt (kein Auto-Neustart)
    created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
