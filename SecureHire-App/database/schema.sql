-- SecureHire database schema (SQLite)
-- Run automatically by server/db.js.  Rebuild a database with:  npm run setup-db -- --reset
PRAGMA foreign_keys = ON;

/* ---------- Module 1: Registration, Authentication & Account Management ---------- */
CREATE TABLE IF NOT EXISTS users (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  name                 TEXT    NOT NULL,
  email                TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash        TEXT    NOT NULL,                       
  role                 TEXT    NOT NULL CHECK (role IN ('Admin','Recruiter','Applicant','Interviewer','HR Manager')),
  company              TEXT,                                   
  status               TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending','suspended')),
  phone_enc            TEXT,                                   
  cnic_enc             TEXT,                                  
  city                 TEXT,
  headline             TEXT,
  mfa_secret_enc       TEXT,                                   
  mfa_enabled          INTEGER NOT NULL DEFAULT 0,
  mfa_last_step        INTEGER NOT NULL DEFAULT 0,             
  failed_logins        INTEGER NOT NULL DEFAULT 0,
  locked_until         INTEGER,                                
  token_version        INTEGER NOT NULL DEFAULT 0,             
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS password_resets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT    NOT NULL UNIQUE,                          
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);

CREATE TABLE IF NOT EXISTS revoked_tokens (
  jti        TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

/* ---------- Module 2: Job Posting & Search ---------- */
CREATE TABLE IF NOT EXISTS jobs (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  title            TEXT    NOT NULL,
  company          TEXT    NOT NULL,
  category         TEXT    NOT NULL,
  type             TEXT    NOT NULL,
  location         TEXT    NOT NULL,
  blurb            TEXT    NOT NULL,
  responsibilities TEXT    NOT NULL,                           
  deadline         TEXT,
  salary_min       INTEGER,
  salary_max       INTEGER,
  posted_by        INTEGER REFERENCES users(id),
  status           TEXT    NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','active','rejected','withdrawn','removed')),
  review_note      TEXT,
  reviewed_by      INTEGER REFERENCES users(id),
  reviewed_at      TEXT,
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT
);

CREATE TABLE IF NOT EXISTS job_reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id      INTEGER NOT NULL REFERENCES jobs(id),
  reporter_id INTEGER NOT NULL REFERENCES users(id),
  reason      TEXT    NOT NULL,
  details     TEXT,
  status      TEXT    NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','Dismissed','Job removed')),
  handled_by  INTEGER REFERENCES users(id),
  handled_at  TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (job_id, reporter_id)
);

/* ---------- Module 3: Application Management ---------- */
CREATE TABLE IF NOT EXISTS applications (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ref          TEXT    UNIQUE,
  applicant_id INTEGER NOT NULL REFERENCES users(id),
  job_id       INTEGER NOT NULL REFERENCES jobs(id),
  status       TEXT    NOT NULL DEFAULT 'Submitted'
               CHECK (status IN ('Submitted','Shortlisted','Interview','Selected','Offered','Hired','Declined','Rejected')),
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (applicant_id, job_id)
);

CREATE TABLE IF NOT EXISTS application_history (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  status         TEXT    NOT NULL,
  note           TEXT,
  changed_by     INTEGER REFERENCES users(id),
  changed_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- CV stored on the server (one per applicant)
CREATE TABLE IF NOT EXISTS cv_files (
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  stored_name   TEXT    NOT NULL UNIQUE,
  original_name TEXT    NOT NULL,
  mime_type     TEXT    NOT NULL,
  size_bytes    INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 2097152),
  uploaded_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

/* ---------- Module 4: Interview Management ---------- */
CREATE TABLE IF NOT EXISTS interviews (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL REFERENCES applications(id),
  interviewer_id INTEGER NOT NULL REFERENCES users(id),
  scheduled_at   TEXT    NOT NULL,
  mode           TEXT    NOT NULL CHECK (mode IN ('On-site','Video call','Phone')),
  location       TEXT    NOT NULL,
  status         TEXT    NOT NULL DEFAULT 'Scheduled' CHECK (status IN ('Scheduled','Completed','Cancelled')),
  created_by     INTEGER REFERENCES users(id),
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS evaluations (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  interview_id    INTEGER NOT NULL UNIQUE REFERENCES interviews(id),
  interviewer_id  INTEGER NOT NULL REFERENCES users(id),
  technical       INTEGER CHECK (technical BETWEEN 1 AND 5),
  communication   INTEGER CHECK (communication BETWEEN 1 AND 5),
  problem_solving INTEGER CHECK (problem_solving BETWEEN 1 AND 5),
  culture_fit     INTEGER CHECK (culture_fit BETWEEN 1 AND 5),
  recommendation  TEXT    CHECK (recommendation IN ('Strong hire','Hire','No hire','Strong no hire')),
  comments        TEXT,
  submitted       INTEGER NOT NULL DEFAULT 0,
  submitted_at    TEXT,
  integrity_hash  TEXT,                                       
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- A submitted scorecard can never be changed or deleted (enforced by the database itself).
CREATE TRIGGER IF NOT EXISTS evaluations_lock_update BEFORE UPDATE ON evaluations
  WHEN OLD.submitted = 1 BEGIN SELECT RAISE(ABORT, 'evaluation is locked after submission'); END;
CREATE TRIGGER IF NOT EXISTS evaluations_lock_delete BEFORE DELETE ON evaluations
  WHEN OLD.submitted = 1 BEGIN SELECT RAISE(ABORT, 'evaluation is locked after submission'); END;

/* ---------- Module 5: HR Dashboard & Hiring Decisions ---------- */
CREATE TABLE IF NOT EXISTS offers (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL REFERENCES applications(id),
  salary_enc     TEXT    NOT NULL,                            
  start_date     TEXT    NOT NULL,
  expires_on     TEXT    NOT NULL,
  notes          TEXT,
  status         TEXT    NOT NULL DEFAULT 'Issued' CHECK (status IN ('Issued','Accepted','Declined','Withdrawn')),
  issued_by      INTEGER NOT NULL REFERENCES users(id),
  issued_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  responded_at   TEXT
);

/* ---------- Module 6: Administration, Notifications & Audit Logging ---------- */
CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message    TEXT    NOT NULL,
  link       TEXT,
  read_at    TEXT,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Append-only, hash-chained audit log: each row stores SHA-256(row data + previous row's hash).
CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT    NOT NULL,
  actor_id    INTEGER,
  actor_role  TEXT,
  action      TEXT    NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  details     TEXT,
  ip          TEXT,
  prev_hash   TEXT    NOT NULL,
  hash        TEXT    NOT NULL
);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log
  BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log
  BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;

CREATE INDEX IF NOT EXISTS idx_jobs_company      ON jobs(company);
CREATE INDEX IF NOT EXISTS idx_jobs_status       ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_apps_applicant    ON applications(applicant_id);
CREATE INDEX IF NOT EXISTS idx_apps_job          ON applications(job_id);
CREATE INDEX IF NOT EXISTS idx_interviews_app    ON interviews(application_id);
CREATE INDEX IF NOT EXISTS idx_interviews_person ON interviews(interviewer_id);
CREATE INDEX IF NOT EXISTS idx_notifications     ON notifications(user_id, read_at);
CREATE INDEX IF NOT EXISTS idx_users_role        ON users(role, status);

PRAGMA user_version = 2;
