-- 2단계: 기수관·학생 페이지·반 조회용 인덱스
CREATE INDEX IF NOT EXISTS idx_work_members_student ON work_members(student_id);
CREATE INDEX IF NOT EXISTS idx_class_members_student ON class_members(student_id);
CREATE INDEX IF NOT EXISTS idx_classes_year ON classes(school_year, grade);
CREATE INDEX IF NOT EXISTS idx_works_class ON works(class_id_at_creation);
