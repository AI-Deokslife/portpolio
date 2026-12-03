import { studentStanding, type SchoolSettings, type StatusOverride } from "./lib/school";

/**
 * 반은 학년도별로 관리한다.
 * - 그 학년도의 반이 하나도 없으면 학년마다 "1반"을 자동으로 만든다.
 * - 한 학년에 반이 1개뿐이면 그 학년 재학생을 자동으로 배정한다.
 *   (반이 여러 개인 학년은 교사가 직접 배정)
 */
export async function ensureClasses(db: D1Database, schoolYear: number, settings: SchoolSettings): Promise<void> {
  const has = await db.prepare("SELECT 1 FROM classes WHERE school_year = ? LIMIT 1").bind(schoolYear).first();
  if (!has) {
    await db.batch(
      Array.from({ length: settings.programYears }, (_, i) =>
        db
          .prepare("INSERT OR IGNORE INTO classes (school_year, grade, class_no) VALUES (?, ?, 1)")
          .bind(schoolYear, i + 1),
      ),
    );
  }
  await autoAssign(db, schoolYear, settings);
}

async function autoAssign(db: D1Database, schoolYear: number, settings: SchoolSettings): Promise<void> {
  const { results: single } = await db
    .prepare(
      `SELECT grade, MIN(id) AS class_id FROM classes WHERE school_year = ?
        GROUP BY grade HAVING COUNT(*) = 1`,
    )
    .bind(schoolYear)
    .all<{ grade: number; class_id: number }>();
  if (!single.length) return;
  const classByGrade = new Map(single.map((r) => [r.grade, r.class_id]));

  const { results: unassigned } = await db
    .prepare(
      `SELECT s.user_id, s.base_admission_year, s.status_override
         FROM students s JOIN users u ON u.id = s.user_id
        WHERE u.is_active = 1
          AND NOT EXISTS (SELECT 1 FROM class_members cm JOIN classes c ON c.id = cm.class_id
                           WHERE cm.student_id = s.user_id AND c.school_year = ?)`,
    )
    .bind(schoolYear)
    .all<{ user_id: number; base_admission_year: number; status_override: StatusOverride }>();

  const stmts: D1PreparedStatement[] = [];
  for (const s of unassigned) {
    const st = studentStanding(s.base_admission_year, s.status_override, schoolYear, settings);
    if (st.status !== "enrolled") continue;
    const classId = classByGrade.get(st.grade);
    if (classId) {
      stmts.push(db.prepare("INSERT OR IGNORE INTO class_members (class_id, student_id) VALUES (?, ?)").bind(classId, s.user_id));
    }
  }
  if (stmts.length) await db.batch(stmts);
}

/** 학생의 이번 학년도 반 (없으면 null) */
export async function currentClassId(db: D1Database, studentId: number, schoolYear: number): Promise<number | null> {
  const r = await db
    .prepare(
      `SELECT c.id FROM class_members cm JOIN classes c ON c.id = cm.class_id
        WHERE cm.student_id = ? AND c.school_year = ?`,
    )
    .bind(studentId, schoolYear)
    .first<{ id: number }>();
  return r?.id ?? null;
}

/** 이번 학년도에 반이 2개 이상인 학년이 있으면 "여러 반 운영" */
export async function isMultiClass(db: D1Database, schoolYear: number): Promise<boolean> {
  const r = await db
    .prepare("SELECT 1 FROM classes WHERE school_year = ? GROUP BY grade HAVING COUNT(*) > 1 LIMIT 1")
    .bind(schoolYear)
    .first();
  return !!r;
}

export const classLabel = (grade: number, classNo: number) => `${grade}학년 ${classNo}반`;
