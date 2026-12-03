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

export const adminRoutes = new Hono<AppEnv>();

const LOGIN_ID = /^[A-Za-z0-9._-]{3,30}$/;
const OVERRIDES: StatusOverride[] = ["auto", "enrolled", "on_leave", "graduated", "withdrawn"];

/* ---------- 작품 승인 ---------- */

adminRoutes.get("/reviews", async (c) => {
  requireStaff(c);
  const status = c.req.query("status") === "rejected" ? "rejected" : "pending";
  const { results } = await c.env.DB.prepare(
    `SELECT w.id, w.title, w.status, w.submitted_at, w.approved_at, w.grade_at_creation,
            s.real_name, s.admission_year, s.student_no,
            (SELECT f.id FROM work_files f WHERE f.work_id = w.id AND f.kind = 'cover' LIMIT 1) AS cover_id
       FROM works w JOIN students s ON s.user_id = w.owner_id
      WHERE w.status = ?
      ORDER BY w.submitted_at ASC
      LIMIT 200`,
  )
    .bind(status)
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
      cover_id: string | null;
    }>();
  return c.json({
    works: results.map((w) => ({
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
  const cohort = Number(c.req.query("cohort")) || null;
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.login_id, u.is_active, u.must_change_password,
            s.real_name, s.student_no, s.admission_year, s.base_admission_year, s.status_override,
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
