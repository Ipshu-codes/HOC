CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  session_version TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  site TEXT NOT NULL CHECK (site IN ('mhepi-ajima', 'nanak-math')),
  lang TEXT NOT NULL CHECK (lang IN ('en', 'ne')),
  description TEXT NOT NULL,
  story TEXT NOT NULL,
  suggestion TEXT NOT NULL DEFAULT '',
  contributor TEXT,
  anonymous INTEGER NOT NULL CHECK (anonymous IN (0, 1)),
  object_key TEXT NOT NULL UNIQUE,
  image_width INTEGER NOT NULL,
  image_height INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER
);

CREATE INDEX IF NOT EXISTS submissions_status_created
  ON submissions(status, created_at DESC);

CREATE TABLE IF NOT EXISTS request_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
