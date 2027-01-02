-- Ejecutar antes de publicar (una sola vez; puede repetirse sin borrar datos).
CREATE TABLE IF NOT EXISTS readings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  chulucanas REAL NOT NULL CHECK(chulucanas >= 0),
  tambogrande REAL NOT NULL CHECK(tambogrande >= 0),
  sanchez_cerro REAL NOT NULL CHECK(sanchez_cerro >= 0),
  source TEXT,
  raw_text TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(date,time,chulucanas,tambogrande,sanchez_cerro)
);

CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT,
  url TEXT,
  text TEXT,
  received_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
);

CREATE TABLE IF NOT EXISTS login_attempts (
  ip_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
