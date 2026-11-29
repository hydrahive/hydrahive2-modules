PRAGMA foreign_keys = ON;

-- Eine Familie pro Instanz (Zieldokument familie-kalender.md): eine Einstellungszeile mit fester Id 1.
CREATE TABLE IF NOT EXISTS module_familie_settings (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  timezone TEXT NOT NULL DEFAULT 'Europe/Berlin',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT OR IGNORE INTO module_familie_settings(id) VALUES(1);

-- Personen der Familie. user_id (feste Nutzer-Id, nicht der Benutzername) ist leer bei Kindern, Haustieren usw.
CREATE TABLE IF NOT EXISTS module_familie_persons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
  color TEXT NOT NULL CHECK(length(color) = 7 AND substr(color, 1, 1) = '#'),
  user_id TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Ein Konto gehört höchstens einer Person.
CREATE UNIQUE INDEX IF NOT EXISTS idx_module_familie_persons_user
  ON module_familie_persons(user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS module_familie_calendars (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
  color TEXT NOT NULL CHECK(length(color) = 7 AND substr(color, 1, 1) = '#'),
  sichtbar INTEGER NOT NULL DEFAULT 1 CHECK(sichtbar IN (0, 1)),
  kind TEXT NOT NULL DEFAULT 'local' CHECK(kind IN ('local','subscription')),
  url TEXT,
  last_fetch TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK(kind = 'local' OR url IS NOT NULL)
);

-- Termine. Zeitpunkte als UTC, ganztägige Termine als reines Datum, tzid = IANA-Zeitzone des Termins.
-- Serien: rrule am Stammtermin; eine Ausnahme ist eine eigene Zeile mit recurrence_parent_id und recurrence_id
-- (Beginn der ersetzten Wiederholung); cancelled = 1 sagt eine einzelne Wiederholung ab.
CREATE TABLE IF NOT EXISTS module_familie_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL,
  calendar_id INTEGER NOT NULL REFERENCES module_familie_calendars(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 200),
  start_utc TEXT,
  end_utc TEXT,
  all_day INTEGER NOT NULL DEFAULT 0 CHECK(all_day IN (0, 1)),
  start_date TEXT,
  end_date TEXT,
  tzid TEXT NOT NULL DEFAULT 'Europe/Berlin',
  location TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  color TEXT CHECK(color IS NULL OR (length(color) = 7 AND substr(color, 1, 1) = '#')),
  visibility TEXT NOT NULL DEFAULT 'all' CHECK(visibility IN ('all','participants','private')),
  created_by_user_id TEXT NOT NULL,
  rrule TEXT,
  recurrence_parent_id INTEGER REFERENCES module_familie_events(id) ON DELETE CASCADE,
  recurrence_id TEXT,
  cancelled INTEGER NOT NULL DEFAULT 0 CHECK(cancelled IN (0, 1)),
  source_etag TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK((all_day = 1 AND start_date IS NOT NULL AND end_date IS NOT NULL)
        OR (all_day = 0 AND start_utc IS NOT NULL AND end_utc IS NOT NULL))
);
-- Gleiche UID im selben Kalender nur einmal (Stammtermin) bzw. einmal je ersetzter Wiederholung: Import aktualisiert.
CREATE UNIQUE INDEX IF NOT EXISTS idx_module_familie_events_uid
  ON module_familie_events(calendar_id, uid, COALESCE(recurrence_id, ''));
CREATE INDEX IF NOT EXISTS idx_module_familie_events_start ON module_familie_events(start_utc);
CREATE INDEX IF NOT EXISTS idx_module_familie_events_date ON module_familie_events(start_date);
CREATE INDEX IF NOT EXISTS idx_module_familie_events_parent ON module_familie_events(recurrence_parent_id);

CREATE TABLE IF NOT EXISTS module_familie_event_persons (
  event_id INTEGER NOT NULL REFERENCES module_familie_events(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES module_familie_persons(id) ON DELETE CASCADE,
  PRIMARY KEY(event_id, person_id)
);
CREATE INDEX IF NOT EXISTS idx_module_familie_event_persons_person ON module_familie_event_persons(person_id);
