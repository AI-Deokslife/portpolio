import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv, SchoolContext } from "../env";
import { requireStaff, requireUser } from "../auth";
import { body, bool, int, optStr, str } from "../lib/validate";
import { studentCode } from "../lib/mask";
import { studentStanding, type StatusOverride } from "../lib/school";

/** 과제: 교사가 만들고, 학생이 작품을 등록할 때 연결한다 */
export const assignmentRoutes = new Hono<AppEnv>();

interface AssignmentRow {
  id: number;
  title: string;
  description: string;
  school_year: number;
  grade: number | null;
  due_date: string | null;
  is_open: number;
  created_at: string;
  teacher_name?: string | null;
  total?: number;
  approved?: number;
  pending?: number;
}

const toAssignment = (a: AssignmentRow) => ({
  id: a.id,
  title: a.title,
  description: a.description,
  schoolYear: a.school_year,
  grade: a.grade,
  dueDate: a.due_date,
  isOpen: !!a.is_open,
  createdAt: a.created_at,
  teacherName: a.teacher_name ?? null,
  counts: { total: a.total ?? 0, approved: a.approved ?? 0, pending: a.pending ?? 0 },
});

/**
 * 작품에 연결할 수 있는 과제인지 확인.
 * 이번 학년도, 열려 있음, 학년 제한이 있으면 학생 학년과 일치.
 */
export async function checkAssignment(
  db: D1Database,
  assignmentId: number,
  grade: number,
  school: SchoolContext,
): Promise<void> {
  const a = await db
    .prepare("SELECT school_year, grade, is_open FROM assignments WHERE id = ?")
    .bind(assignmentId)
    .first<{ school_year: number; grade: number | null; is_open: number }>();
  if (!a || a.school_year !== school.schoolYear || !a.is_open || (a.grade != null && a.grade !== grade)) {
    throw new HTTPException(400, { message: "선택한 과제에 작품을 연결할 수 없습니다. (마감되었거나 다른 학년 과제)" });
  }
}

/** 학생: 지금 연결할 수 있는 과제 */
assignmentRoutes.get("/me/assignments", async (c) => {
  const user = requireUser(c);
  if (!user.student) return c.json({ assignments: [] });
  const { schoolYear } = c.get("school");
  const { results } = await c.env.DB.prepare(
    `SELECT a.*, t.name AS teacher_name FROM assignments a LEFT JOIN teachers t ON t.user_id = a.created_by
      WHERE a.school_year = ? AND a.is_open = 1 AND (a.grade IS NULL OR a.grade = ?)
      ORDER BY a.due_date IS NULL, a.due_date, a.id DESC`,
  )
    .bind(schoolYear, user.student.grade)
    .all<AssignmentRow>();
  return c.json({ assignments: results.map(toAssignment) });
});

const COUNTS = `
  (SELECT COUNT(*) FROM works w WHERE w.assignment_id = a.id) AS total,
  (SELECT COUNT(*) FROM works w WHERE w.assignment_id = a.id AND w.status = 'approved') AS approved,
  (SELECT COUNT(*) FROM works w WHERE w.assignment_id = a.id AND w.status = 'pending') AS pending`;

assignmentRoutes.get("/admin/assignments", async (c) => {
  requireStaff(c);
  const { schoolYear } = c.get("school");
  const year = Number(c.req.query("year")) || schoolYear;
  const [{ results }, { results: years }] = await Promise.all([
    c.env.DB.prepare(
      `SELECT a.*, t.name AS teacher_name, ${COUNTS}
         FROM assignments a LEFT JOIN teachers t ON t.user_id = a.created_by
        WHERE a.school_year = ? ORDER BY a.is_open DESC, a.id DESC`,
    )
      .bind(year)
      .all<AssignmentRow>(),
    c.env.DB.prepare("SELECT DISTINCT school_year FROM assignments ORDER BY school_year DESC").all<{ school_year: number }>(),
  ]);
  return c.json({
    schoolYear,
    year,
    years: [...new Set([schoolYear, ...years.map((y) => y.school_year)])].sort((a, b) => b - a),
    programYears: c.get("school").settings.programYears,
    assignments: results.map(toAssignment),
  });
});

function readAssignment(b: Record<string, unknown>, programYears: number) {
  const due = optStr(b.dueDate, "마감일", 10);
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new HTTPException(400, { message: "마감일 형식이 올바르지 않습니다." });
  return {
    title: str(b.title, "과제 이름", { max: 80 }),
    description: optStr(b.description, "과제 설명", 2000),
    grade: b.grade == null || b.grade === "" ? null : int(b.grade, "학년", 1, programYears),
    dueDate: due || null,
  };
}

assignmentRoutes.post("/admin/assignments", async (c) => {
  const user = requireStaff(c);
  const { schoolYear, settings } = c.get("school");
  const f = readAssignment(await body(c), settings.programYears);
  const r = await c.env.DB.prepare(
    `INSERT INTO assignments (title, description, school_year, grade, due_date, created_by)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
  )
    .bind(f.title, f.description, schoolYear, f.grade, f.dueDate, user.id)
    .first<{ id: number }>();
  return c.json({ id: r!.id });
});

assignmentRoutes.put("/admin/assignments/:id{[0-9]+}", async (c) => {
  requireStaff(c);
  const b = await body(c);
  const f = readAssignment(b, c.get("school").settings.programYears);
  const r = await c.env.DB.prepare(
    "UPDATE assignments SET title = ?, description = ?, grade = ?, due_date = ?, is_open = ? WHERE id = ?",
  )
    .bind(f.title, f.description, f.grade, f.dueDate, b.isOpen === undefined ? 1 : bool(b.isOpen) ? 1 : 0, Number(c.req.param("id")))
    .run();
  if (!r.meta.changes) throw new HTTPException(404, { message: "과제를 찾을 수 없습니다." });
  return c.json({ ok: true });
});

assignmentRoutes.delete("/admin/assignments/:id{[0-9]+}", async (c) => {
  requireStaff(c);
  const id = Number(c.req.param("id"));
  const used = await c.env.DB.prepare("SELECT 1 FROM works WHERE assignment_id = ? LIMIT 1").bind(id).first();
  if (used) throw new HTTPException(400, { message: "연결된 작품이 있는 과제는 삭제할 수 없습니다. 대신 '마감'하세요." });
  await c.env.DB.prepare("DELETE FROM assignments WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

/** 과제 제출 현황: 연결된 작품 + 아직 작품이 없는 학생 */
assignmentRoutes.get("/admin/assignments/:id{[0-9]+}", async (c) => {
  requireStaff(c);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const a = await db
    .prepare(`SELECT a.*, t.name AS teacher_name, ${COUNTS} FROM assignments a LEFT JOIN teachers t ON t.user_id = a.created_by WHERE a.id = ?`)
    .bind(id)
    .first<AssignmentRow>();
  if (!a) throw new HTTPException(404, { message: "과제를 찾을 수 없습니다." });

  const { results: works } = await db
    .prepare(
      `SELECT w.id, w.title, w.status, w.submitted_at, w.approved_at,
              (SELECT GROUP_CONCAT(s.real_name || ' (' || s.admission_year || '-' || printf('%02d', s.student_no) || ')', ', ')
                 FROM work_members m JOIN students s ON s.user_id = m.student_id WHERE m.work_id = w.id) AS authors
         FROM works w WHERE w.assignment_id = ? ORDER BY w.status = 'approved' DESC, w.submitted_at`,
    )
    .bind(id)
    .all<{ id: number; title: string; status: string; submitted_at: string | null; approved_at: string | null; authors: string }>();

  // 미제출: 그 학년도에 해당 학년(또는 전 학년)인 재학생 중 이 과제에 연결된 작품(공동 포함)이 없는 학생
  const { settings } = c.get("school");
  const { results: students } = await db
    .prepare(
      `SELECT s.user_id, s.real_name, s.admission_year, s.student_no, s.base_admission_year, s.status_override
         FROM students s JOIN users u ON u.id = s.user_id
        WHERE u.is_active = 1 AND NOT EXISTS (
          SELECT 1 FROM work_members m JOIN works w ON w.id = m.work_id
           WHERE m.student_id = s.user_id AND w.assignment_id = ?)
        ORDER BY s.admission_year, s.student_no`,
    )
    .bind(id)
    .all<{
      user_id: number;
      real_name: string;
      admission_year: number;
      student_no: number;
      base_admission_year: number;
      status_override: StatusOverride;
    }>();
  const missing = students
    .filter((s) => {
      const st = studentStanding(s.base_admission_year, s.status_override, a.school_year, settings);
      return st.status === "enrolled" && (a.grade == null || st.grade === a.grade);
    })
    .map((s) => ({ name: s.real_name, code: studentCode(s.admission_year, s.student_no) }));

  return c.json({
    assignment: toAssignment(a),
    works: works.map((w) => ({
      id: w.id,
      title: w.title,
      status: w.status,
      submittedAt: w.submitted_at,
      approvedAt: w.approved_at,
      authors: w.authors,
    })),
    missing,
  });
});
