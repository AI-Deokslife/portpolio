-- 학과 AI 작품 아카이브: 초기 스키마

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login_id TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'teacher', 'student')),
  is_active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 세션 ID는 SHA-256 해시로만 저장
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- 로그인 실패 횟수 (무차별 대입 방지)
CREATE TABLE login_attempts (
  login_id TEXT PRIMARY KEY,
  fail_count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
);

CREATE TABLE teachers (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL
);

-- admission_year: 실제 입학년도(기수, 변하지 않음)
-- base_admission_year: 학년 계산용 (유급·휴학 시 교사가 조정)
-- student_no: 기수 내 번호 → 공개 주소 /s/{기수}-{번호}
CREATE TABLE students (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  real_name TEXT NOT NULL,
  student_no INTEGER NOT NULL,
  admission_year INTEGER NOT NULL,
  base_admission_year INTEGER NOT NULL,
  status_override TEXT NOT NULL DEFAULT 'auto'
    CHECK (status_override IN ('auto', 'enrolled', 'on_leave', 'graduated', 'withdrawn')),
  UNIQUE (admission_year, student_no)
);

-- 반은 학년도별로 관리 (반이 여러 개가 되는 경우 대비)
CREATE TABLE classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  school_year INTEGER NOT NULL,
  grade INTEGER NOT NULL,
  class_no INTEGER NOT NULL,
  UNIQUE (school_year, grade, class_no)
);

CREATE TABLE class_members (
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(user_id) ON DELETE CASCADE,
  number INTEGER,
  PRIMARY KEY (class_id, student_id)
);

CREATE TABLE class_teachers (
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  teacher_id INTEGER NOT NULL REFERENCES teachers(user_id) ON DELETE CASCADE,
  PRIMARY KEY (class_id, teacher_id)
);

CREATE TABLE assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  school_year INTEGER NOT NULL,
  grade INTEGER,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE works (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES students(user_id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  ai_tools TEXT NOT NULL DEFAULT '[]',   -- JSON 배열
  ai_process TEXT NOT NULL DEFAULT '',
  tech_tags TEXT NOT NULL DEFAULT '[]',  -- JSON 배열
  demo_url TEXT,
  github_url TEXT,                       -- 본인·교사만 볼 수 있음
  youtube_url TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending', 'approved', 'rejected')),
  school_year_at_creation INTEGER NOT NULL,
  grade_at_creation INTEGER NOT NULL,
  class_id_at_creation INTEGER REFERENCES classes(id),
  assignment_id INTEGER REFERENCES assignments(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  submitted_at TEXT,
  approved_at TEXT
);
CREATE INDEX idx_works_status ON works(status, approved_at);
CREATE INDEX idx_works_owner ON works(owner_id);

-- 공동 제작자 (소유자 포함)
CREATE TABLE work_members (
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(user_id) ON DELETE CASCADE,
  PRIMARY KEY (work_id, student_id)
);

CREATE TABLE work_files (
  id TEXT PRIMARY KEY,                   -- 랜덤 UUID
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cover', 'screenshot', 'video', 'source')),
  original_name TEXT NOT NULL,           -- 본인·교사만 볼 수 있음
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_work_files_work ON work_files(work_id);

CREATE TABLE reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  teacher_id INTEGER NOT NULL REFERENCES users(id),
  result TEXT NOT NULL CHECK (result IN ('approved', 'rejected')),
  reason TEXT,
  name_exposure_checked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_reviews_work ON reviews(work_id);

CREATE TABLE collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'custom' CHECK (kind IN ('festival', 'monthly', 'custom')),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE collection_items (
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (collection_id, work_id)
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO settings (key, value) VALUES
  ('program_years', '3'),
  ('school_year_start_month', '3');
