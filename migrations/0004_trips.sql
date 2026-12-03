CREATE TABLE IF NOT EXISTS trips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  country TEXT,
  region TEXT,
  notes TEXT,
  source_url TEXT,
  image_url TEXT,
  lat REAL,
  lng REAL,
  status TEXT NOT NULL DEFAULT 'want_to_go' CHECK (status IN ('want_to_go', 'visited')),
  added_by TEXT CHECK (added_by IN ('Pat', 'Miyu')),
  added_date TEXT,
  visit_date TEXT,
  visit_notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_trips_name_lower ON trips (lower(name));
CREATE INDEX IF NOT EXISTS idx_trips_status ON trips (status);
CREATE INDEX IF NOT EXISTS idx_trips_country ON trips (country);
CREATE INDEX IF NOT EXISTS idx_trips_region ON trips (region);