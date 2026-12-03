-- 3D-Werkstatt, S1: "Für den Druck vorbereiten" (bpy/print_prepare.py über Blender). Eigene, kleine Tabelle –
-- unabhängig von module_bild3d_jobs (Bild→3D), weil ein Druck-Auftrag auf einem FERTIGEN Modell im Workspace
-- aufsetzt, nicht auf einem Bild. Zustände: queued -> running -> done | failed | cancelled.
CREATE TABLE IF NOT EXISTS module_bild3d_printprep (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL,
    username      TEXT NOT NULL,
    workspace     TEXT NOT NULL,
    model         TEXT NOT NULL,
    params_json   TEXT NOT NULL DEFAULT '{}',
    state         TEXT NOT NULL DEFAULT 'queued'
                  CHECK (state IN ('queued', 'running', 'done', 'failed', 'cancelled')),
    report_json   TEXT,
    error_code    TEXT,
    error_text    TEXT,
    created_at    REAL NOT NULL,
    started_at    REAL,
    finished_at   REAL
);

CREATE INDEX IF NOT EXISTS idx_module_bild3d_printprep_state ON module_bild3d_printprep (state, created_at);
CREATE INDEX IF NOT EXISTS idx_module_bild3d_printprep_owner ON module_bild3d_printprep (user_id, workspace, created_at DESC);
