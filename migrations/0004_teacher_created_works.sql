-- 교사가 학생 대신 등록한 작품: 등록한 교사 기록 (학생 본인이 등록하면 NULL)
ALTER TABLE works ADD COLUMN created_by INTEGER REFERENCES users(id);
