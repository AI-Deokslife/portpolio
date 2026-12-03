import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../env";
import { requireAdmin, requireStaff } from "../auth";
import { body, bool, int, optStr, str } from "../lib/validate";
import { hashPassword, tempPassword } from "../lib/password";
import { parseStudentRows, type StudentRow } from "../lib/csv";
import { studentCode } from "../lib/mask";
import { studentStanding, type StatusOverride } from "../lib/school";
import { getWork } from "../works";
import { deleteWork } from "./me";
import { classLabel, ensureClasses } from "../classes";

export const adminRoutes = new Hono<AppEnv>();

const LOGIN_ID = /^[A-Za-z0-9._-]{3,30}$/;
const OVERRIDES: StatusOverride[] = ["auto", "enrolled", "on_leave", "graduated", "withdrawn"];

/* ---------- 작품 승인 ---------- */

adminRoutes.get("/reviews", async (c) => {
  const teacher = requireStaff(c);
  const status = c.req.query("status") === "rejected" ? "rejected" : "pending";
  const { results } = await c.env.DB.prepare(
    `SELECT w.id, w.title, w.status, w.submitted_at, w.approved_at, w.grade_at_creation,
            s.real_name, s.admission_year, s.student_no, c.grade AS class_grade, c.class_no,
            (w.class_id_at_creation IN (SELECT class_id FROM class_teachers WHERE teacher_id = ?)) AS mine,
            (SELECT COUNT(*) - 1 FROM work_members m WHERE m.work_id = w.id) AS coauthors,
            (SELECT f.id FROM work_files f WHERE f.work_id = w.id AND f.kind = 'cover' LIMIT 1) AS cover_id
       FROM works w JOIN students s ON s.user_id = w.owner_id
       LEFT JOIN classes c ON c.id = w.class_id_at_creation
      WHERE w.status = ?
      ORDER BY mine DESC, w.submitted_at ASC
      LIMIT 200`,
  )
    .bind(teacher.id, status)
    .all<{
      id: number;
      title: string;
      status: string;
      submitted_at: string | null;
      approved_at: string | null;
      grade_at_creation: number;
      real_name: string;
      admission_year: number;
      student_no: number;
      class_grade: number | null;
      class_no: number | null;
      mine: number;
      coauthors: number;
      cover_id: string | null;
    }>();
  return c.json({
    works: results.map((w) => ({
      classLabel: w.class_grade ? classLabel(w.class_grade, w.class_no!) : null,
      isMyClass: !!w.mine,
      coauthors: w.coauthors,
      id: w.id,
      title: w.title,
      status: w.status,
      submittedAt: w.submitted_at,
      // 승인된 적이 있는데 다시 대기 중 = 링크·파일이 바뀐 재승인 요청
      isResubmission: !!w.approved_at,
      grade: w.grade_at_creation,
      author: w.real_name,
      code: studentCode(w.admission_year, w.student_no),
      coverId: w.cover_id,
    })),
  });
});

adminRoutes.post("/works/:id{[0-9]+}/review", async (c) => {
  const teacher = requireStaff(c);
  const work = await getWork(c.env.DB, Number(c.req.param("id")));
  if (work.status !== "pending") throw new HTTPException(400, { message: "승인 대기 중인 작품이 아닙니다." });
  const b = await body(c);
  const result = b.result === "approved" ? "approved" : b.result === "rejected" ? "rejected" : null;
  if (!result) throw new HTTPException(400, { message: "승인 또는 반려를 선택해 주세요." });
  const reason = optStr(b.reason, "사유", 1000);
  const checked = bool(b.nameExposureChecked);
  if (result === "approved" && !checked) {
    throw new HTTPException(400, { message: "실명 노출 여부를 확인했다고 체크해 주세요." });
  }
  if (result === "rejected" && !reason) throw new HTTPException(400, { message: "반려 사유를 입력해 주세요." });

  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO reviews (work_id, teacher_id, result, reason, name_exposure_checked) VALUES (?, ?, ?, ?, ?)",
    ).bind(work.id, teacher.id, result, reason || null, checked ? 1 : 0),
    result === "approved"
      ? c.env.DB.prepare("UPDATE works SET status = 'approved', approved_at = datetime('now') WHERE id = ?").bind(work.id)
      : c.env.DB.prepare("UPDATE works SET status = 'rejected' WHERE id = ?").bind(work.id),
  ]);
  return c.json({ ok: true });
});

/**
 * 일괄 승인·반려 (승인 대기 작품만). 승인은 실명 노출 확인 필수, 반려는 공통 사유 필수.
 * 상태가 바뀐 작품(이미 처리됨 등)은 건너뛰고 개수를 알려 준다.
 */
adminRoutes.post("/works/bulk-review", async (c) => {
  const teacher = requireStaff(c);
  const b = await body(c);
  const result = b.result === "approved" ? "approved" : b.result === "rejected" ? "rejected" : null;
  if (!result) throw new HTTPException(400, { message: "승인 또는 반려를 선택해 주세요." });
  if (!Array.isArray(b.workIds) || !b.workIds.length || b.workIds.length > 100) {
    throw new HTTPException(400, { message: "작품을 1~100개 선택해 주세요." });
  }
  const ids = [...new Set(b.workIds.map((v) => int(v, "작품", 1, Number.MAX_SAFE_INTEGER)))];
  const reason = optStr(b.reason, "사유", 1000);
  const checked = bool(b.nameExposureChecked);
  if (result === "approved" && !checked) throw new HTTPException(400, { message: "실명 노출 여부를 확인했다고 체크해 주세요." });
  if (result === "rejected" && !reason) throw new HTTPException(400, { message: "반려 사유를 입력해 주세요." });
  const db = c.env.DB;
  const { results } = await db
    .prepare(`SELECT id FROM works WHERE status = 'pending' AND id IN (${ids.map(() => "?").join(",")})`)
    .bind(...ids)
    .all<{ id: number }>();
  const target = results.map((r) => r.id);
  if (target.length) {
    await db.batch(
      target.flatMap((id) => [
        db
          .prepare("INSERT INTO reviews (work_id, teacher_id, result, reason, name_exposure_checked) VALUES (?, ?, ?, ?, ?)")
          .bind(id, teacher.id, result, reason || null, checked ? 1 : 0),
        result === "approved"
          ? db.prepare("UPDATE works SET status = 'approved', approved_at = datetime('now') WHERE id = ? AND status = 'pending'").bind(id)
          : db.prepare("UPDATE works SET status = 'rejected' WHERE id = ? AND status = 'pending'").bind(id),
      ]),
    );
  }
  return c.json({ ok: true, done: target.length, skipped: ids.length - target.length });
});

/** 승인된 작품 공개 중단 (반려 상태로 되돌림) */
adminRoutes.post("/works/:id{[0-9]+}/unpublish", async (c) => {
  const teacher = requireStaff(c);
  const work = await getWork(c.env.DB, Number(c.req.param("id")));
  if (work.status !== "approved") throw new HTTPException(400, { message: "공개 중인 작품이 아닙니다." });
  const reason = optStr((await body(c)).reason, "사유", 1000);
  if (!reason) throw new HTTPException(400, { message: "공개 중단 사유를 입력해 주세요." });
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO reviews (work_id, teacher_id, result, reason) VALUES (?, ?, 'rejected', ?)").bind(
      work.id,
      teacher.id,
      reason,
    ),
    c.env.DB.prepare("UPDATE works SET status = 'rejected' WHERE id = ?").bind(work.id),
  ]);
  return c.json({ ok: true });
});

adminRoutes.delete("/works/:id{[0-9]+}", async (c) => {
  requireStaff(c);
  const work = await getWork(c.env.DB, Number(c.req.param("id")));
  await deleteWork(c.env, work.id);
  return c.json({ ok: true });
});

/* ---------- 학생 관리 ---------- */

adminRoutes.get("/students", async (c) => {
  requireStaff(c);
  const { settings, schoolYear } = c.get("school");
  await ensureClasses(c.env.DB, schoolYear, settings);
  const cohort = Number(c.req.query("cohort")) || null;
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.login_id, u.is_active, u.must_change_password,
            s.real_name, s.student_no, s.admission_year, s.base_admission_year, s.status_override,
            (SELECT c.id FROM class_members cm JOIN classes c ON c.id = cm.class_id
              WHERE cm.student_id = u.id AND c.school_year = ${Number(schoolYear)}) AS class_id,
            (SELECT c.class_no FROM class_members cm JOIN classes c ON c.id = cm.class_id
              WHERE cm.student_id = u.id AND c.school_year = ${Number(schoolYear)}) AS class_no,
            (SELECT COUNT(*) FROM work_members m JOIN works w ON w.id = m.work_id
              WHERE m.student_id = u.id AND w.status = 'approved') AS approved_count,
            (SELECT COUNT(*) FROM work_members m JOIN works w ON w.id = m.work_id
              WHERE m.student_id = u.id AND w.status = 'pending') AS pending_count
       FROM users u JOIN students s ON s.user_id = u.id
      ${cohort ? "WHERE s.admission_year = ?" : ""}
      ORDER BY s.admission_year DESC, s.student_no`,
  )
    .bind(...(cohort ? [cohort] : []))
    .all<{
      id: number;
      login_id: string;
      is_active: number;
      must_change_password: number;
      real_name: string;
      student_no: number;
      admission_year: number;
      base_admission_year: number;
      status_override: StatusOverride;
      approved_count: number;
      pending_count: number;
      class_id: number | null;
      class_no: number | null;
    }>();
  const { results: cohorts } = await c.env.DB.prepare(
    "SELECT DISTINCT admission_year AS cohort FROM students ORDER BY admission_year DESC",
  ).all<{ cohort: number }>();
  return c.json({
    schoolYear,
    cohorts: cohorts.map((r) => r.cohort),
    students: results.map((s) => {
      const standing = studentStanding(s.base_admission_year, s.status_override, schoolYear, settings);
      return {
        id: s.id,
        loginId: s.login_id,
        name: s.real_name,
        code: studentCode(s.admission_year, s.student_no),
        studentNo: s.student_no,
        admissionYear: s.admission_year,
        baseAdmissionYear: s.base_admission_year,
        statusOverride: s.status_override,
        status: standing.status,
        grade: standing.grade,
        isActive: !!s.is_active,
        mustChangePassword: !!s.must_change_password,
        approvedCount: s.approved_count,
        pendingCount: s.pending_count,
        classId: s.class_id,
        classLabel: s.class_no && standing.status === "enrolled" ? classLabel(standing.grade, s.class_no) : null,
      };
    }),
  });
});

/** 중복 확인 후 학생을 한 번에 등록. 임시 비밀번호는 응답으로 한 번만 보여준다. */
async function insertStudents(db: D1Database, rows: StudentRow[]) {
  const errors: string[] = [];
  const seenId = new Set<string>();
  const seenNo = new Set<string>();
  for (const r of rows) {
    const no = `${r.admissionYear}-${r.studentNo}`;
    if (seenId.has(r.loginId.toLowerCase())) errors.push(`${r.line}행: 로그인ID가 표 안에서 중복됩니다 (${r.loginId})`);
    if (seenNo.has(no)) errors.push(`${r.line}행: 같은 기수에 같은 번호가 있습니다 (${no})`);
    seenId.add(r.loginId.toLowerCase());
    seenNo.add(no);
  }
  if (rows.length) {
    const existingIds = await db
      .prepare(`SELECT login_id FROM users WHERE lower(login_id) IN (${rows.map(() => "?").join(",")})`)
      .bind(...rows.map((r) => r.loginId.toLowerCase()))
      .all<{ login_id: string }>();
    for (const e of existingIds.results) errors.push(`이미 사용 중인 로그인ID입니다: ${e.login_id}`);
    const years = [...new Set(rows.map((r) => r.admissionYear))];
    const existingNos = await db
      .prepare(`SELECT admission_year, student_no FROM students WHERE admission_year IN (${years.map(() => "?").join(",")})`)
      .bind(...years)
      .all<{ admission_year: number; student_no: number }>();
    const taken = new Set(existingNos.results.map((e) => `${e.admission_year}-${e.student_no}`));
    for (const r of rows) {
      if (taken.has(`${r.admissionYear}-${r.studentNo}`)) {
        errors.push(`${r.line}행: ${r.admissionYear}학번 ${r.studentNo}번은 이미 등록되어 있습니다`);
      }
    }
  }
  if (errors.length) return { errors, created: [] };

  const created: { loginId: string; name: string; code: string; tempPassword: string }[] = [];
  const stmts: D1PreparedStatement[] = [];
  for (const r of rows) {
    const pw = r.password ?? tempPassword();
    created.push({ loginId: r.loginId, name: r.name, code: studentCode(r.admissionYear, r.studentNo), tempPassword: pw });
    stmts.push(
      db
        .prepare("INSERT INTO users (login_id, password_hash, role, must_change_password) VALUES (?, ?, 'student', 1)")
        .bind(r.loginId, await hashPassword(pw)),
      db
        .prepare(
          `INSERT INTO students (user_id, real_name, student_no, admission_year, base_admission_year)
           VALUES (last_insert_rowid(), ?, ?, ?, ?)`,
        )
        .bind(r.name, r.studentNo, r.admissionYear, r.admissionYear),
    );
  }
  await db.batch(stmts); // 하나라도 실패하면 전체 취소
  return { errors: [], created };
}

adminRoutes.post("/students", async (c) => {
  requireStaff(c);
  const b = await body(c);
  const row: StudentRow = {
    line: 1,
    loginId: str(b.loginId, "로그인ID", { pattern: LOGIN_ID }),
    name: str(b.name, "이름", { max: 30 }),
    admissionYear: int(b.admissionYear, "입학년도", 2000, 2100),
    studentNo: int(b.studentNo, "번호", 1, 999),
  };
  const result = await insertStudents(c.env.DB, [row]);
  if (result.errors.length) throw new HTTPException(400, { message: result.errors.join("\n") });
  return c.json(result);
});

adminRoutes.post("/students/bulk", async (c) => {
  requireStaff(c);
  const b = await body(c);
  const text = str(b.text, "등록할 표", { max: 200_000 });
  const { rows, errors } = parseStudentRows(text);
  if (rows.length > 300) throw new HTTPException(400, { message: "한 번에 300명까지 등록할 수 있습니다." });
  if (!errors.length && !rows.length) errors.push("등록할 학생이 없습니다.");
  if (errors.length) return c.json({ errors, created: [] });
  if (bool(b.dryRun)) {
    return c.json({ errors: [], preview: rows.map((r) => ({ ...r, code: studentCode(r.admissionYear, r.studentNo) })) });
  }
  return c.json(await insertStudents(c.env.DB, rows));
});

adminRoutes.patch("/students/:id{[0-9]+}", async (c) => {
  requireStaff(c);
  const id = Number(c.req.param("id"));
  const exists = await c.env.DB.prepare("SELECT 1 FROM students WHERE user_id = ?").bind(id).first();
  if (!exists) throw new HTTPException(404, { message: "학생을 찾을 수 없습니다." });
  const b = await body(c);
  const stmts: D1PreparedStatement[] = [];
  if (b.name !== undefined) {
    stmts.push(c.env.DB.prepare("UPDATE students SET real_name = ? WHERE user_id = ?").bind(str(b.name, "이름", { max: 30 }), id));
  }
  if (b.baseAdmissionYear !== undefined) {
    stmts.push(
      c.env.DB.prepare("UPDATE students SET base_admission_year = ? WHERE user_id = ?").bind(
        int(b.baseAdmissionYear, "기준 입학년도", 2000, 2100),
        id,
      ),
    );
  }
  if (b.statusOverride !== undefined) {
    if (!OVERRIDES.includes(b.statusOverride as StatusOverride)) {
      throw new HTTPException(400, { message: "상태 값이 올바르지 않습니다." });
    }
    stmts.push(c.env.DB.prepare("UPDATE students SET status_override = ? WHERE user_id = ?").bind(b.statusOverride, id));
  }
  if (b.isActive !== undefined) {
    const active = bool(b.isActive);
    stmts.push(c.env.DB.prepare("UPDATE users SET is_active = ? WHERE id = ?").bind(active ? 1 : 0, id));
    if (!active) stmts.push(c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id));
  }
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

/** 비밀번호 초기화: 교사는 학생만, 최고 관리자는 교사도 가능 */
adminRoutes.post("/users/:id{[0-9]+}/reset-password", async (c) => {
  const actor = requireStaff(c);
  const id = Number(c.req.param("id"));
  const target = await c.env.DB.prepare("SELECT id, role FROM users WHERE id = ?")
    .bind(id)
    .first<{ id: number; role: string }>();
  if (!target) throw new HTTPException(404, { message: "계정을 찾을 수 없습니다." });
  if (target.id === actor.id) throw new HTTPException(400, { message: "본인 비밀번호는 '비밀번호 변경'에서 바꿔 주세요." });
  if (target.role !== "student" && actor.role !== "admin") {
    throw new HTTPException(403, { message: "교사 계정의 비밀번호는 최고 관리자만 초기화할 수 있습니다." });
  }
  const pw = tempPassword();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?").bind(
      await hashPassword(pw),
      id,
    ),
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM login_attempts WHERE login_id = (SELECT login_id FROM users WHERE id = ?)").bind(id),
  ]);
  return c.json({ tempPassword: pw });
});

/* ---------- 교사 계정 (최고 관리자) ---------- */

adminRoutes.get("/teachers", async (c) => {
  requireAdmin(c);
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.login_id, u.role, u.is_active, u.must_change_password, t.name, u.created_at
       FROM users u JOIN teachers t ON t.user_id = u.id
      ORDER BY u.role = 'admin' DESC, t.name`,
  ).all<{
    id: number;
    login_id: string;
    role: string;
    is_active: number;
    must_change_password: number;
    name: string;
    created_at: string;
  }>();
  return c.json({
    teachers: results.map((t) => ({
      id: t.id,
      loginId: t.login_id,
      name: t.name,
      role: t.role,
      isActive: !!t.is_active,
      mustChangePassword: !!t.must_change_password,
      createdAt: t.created_at,
    })),
  });
});

adminRoutes.post("/teachers", async (c) => {
  requireAdmin(c);
  const b = await body(c);
  const loginId = str(b.loginId, "로그인ID", { pattern: LOGIN_ID });
  const name = str(b.name, "이름", { max: 30 });
  const role = b.role === "admin" ? "admin" : "teacher";
  const dup = await c.env.DB.prepare("SELECT 1 FROM users WHERE lower(login_id) = lower(?)").bind(loginId).first();
  if (dup) throw new HTTPException(400, { message: "이미 사용 중인 로그인ID입니다." });
  const pw = tempPassword();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO users (login_id, password_hash, role, must_change_password) VALUES (?, ?, ?, 1)").bind(
      loginId,
      await hashPassword(pw),
      role,
    ),
    c.env.DB.prepare("INSERT INTO teachers (user_id, name) VALUES (last_insert_rowid(), ?)").bind(name),
  ]);
  return c.json({ loginId, name, tempPassword: pw });
});

adminRoutes.patch("/teachers/:id{[0-9]+}", async (c) => {
  const actor = requireAdmin(c);
  const id = Number(c.req.param("id"));
  const target = await c.env.DB.prepare(
    "SELECT u.id, u.role, u.is_active FROM users u JOIN teachers t ON t.user_id = u.id WHERE u.id = ?",
  )
    .bind(id)
    .first<{ id: number; role: string; is_active: number }>();
  if (!target) throw new HTTPException(404, { message: "교사를 찾을 수 없습니다." });
  const b = await body(c);
  const newRole = b.role === undefined ? target.role : b.role === "admin" ? "admin" : "teacher";
  const newActive = b.isActive === undefined ? !!target.is_active : bool(b.isActive);

  if (id === actor.id && (newRole !== "admin" || !newActive)) {
    throw new HTTPException(400, { message: "본인의 관리자 권한을 해제하거나 계정을 중지할 수 없습니다." });
  }
  if (target.role === "admin" && (newRole !== "admin" || !newActive)) {
    const others = await c.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND is_active = 1 AND id != ?",
    )
      .bind(id)
      .first<{ n: number }>();
    if (!others || others.n < 1) throw new HTTPException(400, { message: "최고 관리자는 최소 1명 있어야 합니다." });
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare("UPDATE users SET role = ?, is_active = ? WHERE id = ?").bind(newRole, newActive ? 1 : 0, id),
  ];
  if (b.name !== undefined) {
    stmts.push(c.env.DB.prepare("UPDATE teachers SET name = ? WHERE user_id = ?").bind(str(b.name, "이름", { max: 30 }), id));
  }
  if (!newActive) stmts.push(c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

/* ---------- 설정 (최고 관리자) ---------- */

adminRoutes.get("/settings", (c) => {
  requireStaff(c);
  return c.json(c.get("school"));
});

adminRoutes.put("/settings", async (c) => {
  requireAdmin(c);
  const b = await body(c);
  const programYears = int(b.programYears, "수업 연한", 1, 6);
  const startMonth = int(b.startMonth, "학년도 시작 월", 1, 12);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE settings SET value = ? WHERE key = 'program_years'").bind(String(programYears)),
    c.env.DB.prepare("UPDATE settings SET value = ? WHERE key = 'school_year_start_month'").bind(String(startMonth)),
  ]);
  return c.json({ ok: true });
});

/* ---------- 반 관리 ---------- */

adminRoutes.get("/classes", async (c) => {
  requireStaff(c);
  const { settings, schoolYear } = c.get("school");
  await ensureClasses(c.env.DB, schoolYear, settings);
  const year = Number(c.req.query("year")) || schoolYear;
  const db = c.env.DB;

  const [{ results: classes }, { results: members }, { results: classTeachers }, { results: teachers }, { results: years }] =
    await Promise.all([
      db.prepare("SELECT id, grade, class_no FROM classes WHERE school_year = ? ORDER BY grade, class_no").bind(year).all<{
        id: number;
        grade: number;
        class_no: number;
      }>(),
      db
        .prepare(
          `SELECT cm.class_id, cm.student_id, s.real_name, s.admission_year, s.student_no
             FROM class_members cm JOIN classes c ON c.id = cm.class_id JOIN students s ON s.user_id = cm.student_id
            WHERE c.school_year = ? ORDER BY s.admission_year, s.student_no`,
        )
        .bind(year)
        .all<{ class_id: number; student_id: number; real_name: string; admission_year: number; student_no: number }>(),
      db
        .prepare(
          `SELECT ct.class_id, ct.teacher_id FROM class_teachers ct JOIN classes c ON c.id = ct.class_id
            WHERE c.school_year = ?`,
        )
        .bind(year)
        .all<{ class_id: number; teacher_id: number }>(),
      db
        .prepare("SELECT u.id, t.name FROM users u JOIN teachers t ON t.user_id = u.id WHERE u.is_active = 1 ORDER BY t.name")
        .all<{ id: number; name: string }>(),
      db.prepare("SELECT DISTINCT school_year FROM classes ORDER BY school_year DESC").all<{ school_year: number }>(),
    ]);

  // 이번 학년도라면 아직 반이 없는 재학생 목록 (반이 여러 개인 학년)
  let unassigned: { id: number; name: string; code: string; grade: number }[] = [];
  if (year === schoolYear) {
    const { results } = await db
      .prepare(
        `SELECT s.user_id, s.real_name, s.admission_year, s.student_no, s.base_admission_year, s.status_override
           FROM students s JOIN users u ON u.id = s.user_id
          WHERE u.is_active = 1 AND NOT EXISTS (
            SELECT 1 FROM class_members cm JOIN classes c ON c.id = cm.class_id
             WHERE cm.student_id = s.user_id AND c.school_year = ?)
          ORDER BY s.admission_year, s.student_no`,
      )
      .bind(year)
      .all<{
        user_id: number;
        real_name: string;
        admission_year: number;
        student_no: number;
        base_admission_year: number;
        status_override: StatusOverride;
      }>();
    unassigned = results
      .map((s) => ({ s, st: studentStanding(s.base_admission_year, s.status_override, year, settings) }))
      .filter(({ st }) => st.status === "enrolled")
      .map(({ s, st }) => ({
        id: s.user_id,
        name: s.real_name,
        code: studentCode(s.admission_year, s.student_no),
        grade: st.grade,
      }));
  }

  return c.json({
    schoolYear,
    year,
    years: [...new Set([schoolYear, ...years.map((y) => y.school_year)])].sort((a, b) => b - a),
    programYears: settings.programYears,
    teachers,
    unassigned,
    classes: classes.map((cl) => ({
      id: cl.id,
      grade: cl.grade,
      classNo: cl.class_no,
      label: classLabel(cl.grade, cl.class_no),
      teacherIds: classTeachers.filter((t) => t.class_id === cl.id).map((t) => t.teacher_id),
      members: members
        .filter((m) => m.class_id === cl.id)
        .map((m) => ({ id: m.student_id, name: m.real_name, code: studentCode(m.admission_year, m.student_no) })),
    })),
  });
});

/** 반 추가 (최고 관리자): 그 학년의 다음 번호로 */
adminRoutes.post("/classes", async (c) => {
  requireAdmin(c);
  const { settings, schoolYear } = c.get("school");
  const b = await body(c);
  const year = int(b.year ?? schoolYear, "학년도", 2000, 2100);
  const grade = int(b.grade, "학년", 1, settings.programYears);
  await c.env.DB.prepare(
    `INSERT INTO classes (school_year, grade, class_no)
     VALUES (?, ?, (SELECT COALESCE(MAX(class_no), 0) + 1 FROM classes WHERE school_year = ? AND grade = ?))`,
  )
    .bind(year, grade, year, grade)
    .run();
  return c.json({ ok: true });
});

/** 반 삭제 (최고 관리자): 배정된 학생과 작품 기록이 없을 때만 */
adminRoutes.delete("/classes/:id{[0-9]+}", async (c) => {
  requireAdmin(c);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const cl = await db.prepare("SELECT school_year, grade FROM classes WHERE id = ?").bind(id).first<{ school_year: number; grade: number }>();
  if (!cl) throw new HTTPException(404, { message: "반을 찾을 수 없습니다." });
  const used = await db
    .prepare(
      "SELECT (SELECT COUNT(*) FROM class_members WHERE class_id = ?) + (SELECT COUNT(*) FROM works WHERE class_id_at_creation = ?) AS n",
    )
    .bind(id, id)
    .first<{ n: number }>();
  if (used && used.n > 0) throw new HTTPException(400, { message: "학생이 배정되어 있거나 작품 기록이 있는 반은 삭제할 수 없습니다." });
  const siblings = await db
    .prepare("SELECT COUNT(*) AS n FROM classes WHERE school_year = ? AND grade = ?")
    .bind(cl.school_year, cl.grade)
    .first<{ n: number }>();
  if (!siblings || siblings.n <= 1) throw new HTTPException(400, { message: "학년마다 반이 최소 1개 있어야 합니다." });
  await db.prepare("DELETE FROM classes WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

/** 학생을 반에 배정 (같은 학년도의 다른 반에서는 빠진다) */
adminRoutes.post("/classes/:id{[0-9]+}/members", async (c) => {
  requireStaff(c);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const cl = await db.prepare("SELECT school_year FROM classes WHERE id = ?").bind(id).first<{ school_year: number }>();
  if (!cl) throw new HTTPException(404, { message: "반을 찾을 수 없습니다." });
  const b = await body(c);
  if (!Array.isArray(b.studentIds) || b.studentIds.length === 0 || b.studentIds.length > 300) {
    throw new HTTPException(400, { message: "배정할 학생을 선택해 주세요." });
  }
  const ids = b.studentIds.map((v) => int(v, "학생", 1, Number.MAX_SAFE_INTEGER));
  const stmts: D1PreparedStatement[] = [];
  for (const sid of ids) {
    stmts.push(
      db
        .prepare(
          "DELETE FROM class_members WHERE student_id = ? AND class_id IN (SELECT id FROM classes WHERE school_year = ?)",
        )
        .bind(sid, cl.school_year),
      db
        .prepare("INSERT INTO class_members (class_id, student_id) SELECT ?, user_id FROM students WHERE user_id = ?")
        .bind(id, sid),
    );
  }
  await db.batch(stmts);
  return c.json({ ok: true });
});

/** 반 담당 교사 지정 */
adminRoutes.put("/classes/:id{[0-9]+}/teachers", async (c) => {
  requireStaff(c);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const cl = await db.prepare("SELECT 1 FROM classes WHERE id = ?").bind(id).first();
  if (!cl) throw new HTTPException(404, { message: "반을 찾을 수 없습니다." });
  const b = await body(c);
  if (!Array.isArray(b.teacherIds) || b.teacherIds.length > 20) throw new HTTPException(400, { message: "교사 목록이 올바르지 않습니다." });
  const ids = b.teacherIds.map((v) => int(v, "교사", 1, Number.MAX_SAFE_INTEGER));
  await db.batch([
    db.prepare("DELETE FROM class_teachers WHERE class_id = ?").bind(id),
    ...ids.map((tid) =>
      db.prepare("INSERT INTO class_teachers (class_id, teacher_id) SELECT ?, user_id FROM teachers WHERE user_id = ?").bind(id, tid),
    ),
  ]);
  return c.json({ ok: true });
});
