-- 3D-Werkstatt, Etappe E1a: Aufträge. Jeder Auftrag gehört einem Nutzer (feste ID) UND einem Workspace.
-- Zustände: queued -> running -> post -> done | failed | cancelled. Alle Zeiten sind Unix-Sekunden (REAL).
CREATE TABLE IF NOT EXISTS module_bild3d_jobs (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL,
    username      TEXT NOT NULL,
    workspace     TEXT NOT NULL,
    state         TEXT NOT NULL DEFAULT 'queued'
                  CHECK (state IN ('queued', 'running', 'post', 'done', 'failed', 'cancelled')),
    backend       TEXT NOT NULL,
    backend_ref   TEXT,
    image         TEXT NOT NULL,
    views         TEXT NOT NULL DEFAULT '[]',
    prompt        TEXT NOT NULL DEFAULT '',
    max_triangles INTEGER NOT NULL,
    height_m      REAL NOT NULL,
    quality       TEXT NOT NULL CHECK (quality IN ('fast', 'good')),
    name          TEXT NOT NULL,
    timeout_s     INTEGER NOT NULL,
    progress      REAL NOT NULL DEFAULT 0,
    poll_failures INTEGER NOT NULL DEFAULT 0,
    error_code    TEXT,
    error_text    TEXT,
    result_glb    TEXT,
    result_json   TEXT,
    created_at    REAL NOT NULL,
    started_at    REAL,
    updated_at    REAL NOT NULL,
    finished_at   REAL
);

CREATE INDEX IF NOT EXISTS idx_module_bild3d_jobs_state ON module_bild3d_jobs (state, backend, created_at);
CREATE INDEX IF NOT EXISTS idx_module_bild3d_jobs_owner ON module_bild3d_jobs (user_id, workspace, created_at DESC);
