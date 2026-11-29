-- Prüfungen aus dem Security-Review von Teil 1 (503d0981). SQLite kann CHECK nicht nachträglich anfügen,
-- deshalb Trigger: Zeitformat der Termine und Konsistenz der Kalender-Adresse.

CREATE TRIGGER IF NOT EXISTS trg_module_familie_events_utc_ins
BEFORE INSERT ON module_familie_events
WHEN (NEW.start_utc IS NOT NULL AND NEW.start_utc NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z')
  OR (NEW.end_utc IS NOT NULL AND NEW.end_utc NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z')
BEGIN SELECT RAISE(ABORT, 'utc_format'); END;

CREATE TRIGGER IF NOT EXISTS trg_module_familie_events_utc_upd
BEFORE UPDATE OF start_utc, end_utc ON module_familie_events
WHEN (NEW.start_utc IS NOT NULL AND NEW.start_utc NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z')
  OR (NEW.end_utc IS NOT NULL AND NEW.end_utc NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z')
BEGIN SELECT RAISE(ABORT, 'utc_format'); END;

CREATE TRIGGER IF NOT EXISTS trg_module_familie_calendars_url_ins
BEFORE INSERT ON module_familie_calendars
WHEN NOT ((NEW.kind = 'local' AND NEW.url IS NULL)
          OR (NEW.kind = 'subscription' AND NEW.url IS NOT NULL AND length(NEW.url) <= 2048))
BEGIN SELECT RAISE(ABORT, 'calendar_url'); END;

CREATE TRIGGER IF NOT EXISTS trg_module_familie_calendars_url_upd
BEFORE UPDATE OF kind, url ON module_familie_calendars
WHEN NOT ((NEW.kind = 'local' AND NEW.url IS NULL)
          OR (NEW.kind = 'subscription' AND NEW.url IS NOT NULL AND length(NEW.url) <= 2048))
BEGIN SELECT RAISE(ABORT, 'calendar_url'); END;
