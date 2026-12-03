-- 3단계: 전시 컬렉션·이달의 작품·과제
ALTER TABLE collections ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE collections ADD COLUMN is_public INTEGER NOT NULL DEFAULT 1;
ALTER TABLE collections ADD COLUMN slide_seconds INTEGER NOT NULL DEFAULT 10;
ALTER TABLE collections ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
UPDATE collections SET updated_at = created_at;
CREATE INDEX IF NOT EXISTS idx_collection_items_work ON collection_items(work_id);

ALTER TABLE assignments ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE assignments ADD COLUMN due_date TEXT;
ALTER TABLE assignments ADD COLUMN is_open INTEGER NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS idx_works_assignment ON works(assignment_id);
CREATE INDEX IF NOT EXISTS idx_assignments_year ON assignments(school_year);
