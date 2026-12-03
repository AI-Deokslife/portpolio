import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv, SchoolContext } from "../env";
import { requireStaff } from "../auth";
import { body, bool, int } from "../lib/validate";
import { studentCode } from "../lib/mask";
import { STATUS_LABEL, studentStanding, type StatusOverride } from "../lib/school";
import { getWork, missingForSubmit, type WorkRow } from "../works";
import { currentClassId, ensureClasses } from "../classes";
import { checkUploadSize, deleteWorkFile, findByCode, readWorkFields, resolveCoauthors, uploadWorkFile } from "./me";

/**
 * 교사가 학생 대신 작품 등록·수정.
 * - 졸업생·휴학생 등 상태와 관계없이 등록 가능 (지난 작품 아카이브)
 * - 학년도는 교사가 고르고, 학년은 그 학생의 기준 입학년도로 계산
 * - 교사 수정은 재승인을 거치지 않고, "공개하기"로 바로 공개 (실명 노출 확인 필수)
 */
export const staffWorkRoutes = new Hono<AppEnv>();

interface StudentRow {
  user_id: number;
  real_name: string;
  admission_year: number;
  student_no: number;
  base_admission_year: number;
  status_override: StatusOverride;
}

async function getStudent(db: D1Database, id: number): Promise<StudentRow> {
  const s = await db
    .prepare("SELECT user_id, real_name, admission_year, student_no, base_admission_year, status_override FROM students WHERE user_id = ?")
    .bind(id)
    .first<StudentRow>();
  if (!s) throw new HTTPException(404, { message: "학생을 찾을 수 없습니다." });
  return s;
}

/** 그 학생이 재학했던(또는 재학 중인) 학년도와 학년 */
function studentYears(s: StudentRow, school: SchoolContext) {
  const years: { schoolYear: number; grade: number }[] = [];
  for (let g = 1; g <= school.settings.programYears; g++) {
    const y = s.base_admission_year + g - 1;
    if (y <= school.schoolYear) years.push({ schoolYear: y, grade: g });
  }
  return years.reverse();
}

/** 과제 연결 확인 (교사용): 작품의 학년도·학년과 맞으면 마감 여부와 관계없이 가능 */
async function checkStaffAssignment(db: D1Database, assignmentId: number, schoolYear: number, grade: number) {
  const a = await db
    .prepare("SELECT school_year, grade FROM assignments WHERE id = ?")
    .bind(assignmentId)
    .first<{ school_year: number; grade: number | null }>();
  if (!a || a.school_year !== schoolYear || (a.grade != null && a.grade !== grade)) {
    throw new HTTPException(400, { message: "선택한 과제는 이 작품의 학년도·학년과 맞지 않습니다." });
  }
}

/** 공동 제작자 확인 (교사용): 실명과 상태를 보여 준다 */
staffWorkRoutes.get("/lookup/:code", async (c) => {
  requireStaff(c);
  const s = await findByCode(c.env.DB, c.req.param("code"));
  if (!s) throw new HTTPException(404, { message: "해당 학생코드가 없습니다." });
  const school = c.get("school");
  const st = studentStanding(s.base_admission_year, s.status_override, school.schoolYear, school.settings);
  const code = studentCode(s.admission_year, s.student_no);
  return c.json({ code, name: `${s.real_name} (${code}${st.status === "enrolled" ? "" : ` · ${STATUS_LABEL[st.status]}`})` });
});

/** 대신 등록 화면 준비: 학생 정보와 고를 수 있는 학년도 */
staffWorkRoutes.get("/students/:id{[0-9]+}/work-options", async (c) => {
  requireStaff(c);
  const school = c.get("school");
  const s = await getStudent(c.env.DB, Number(c.req.param("id")));
  const st = studentStanding(s.base_admission_year, s.status_override, school.schoolYear, school.settings);
  return c.json({
    student: {
      id: s.user_id,
      name: s.real_name,
      code: studentCode(s.admission_year, s.student_no),
      status: st.status,
      grade: st.grade,
    },
    years: studentYears(s, school),
  });
});

staffWorkRoutes.post("/students/:id{[0-9]+}/works", async (c) => {
  const teacher = requireStaff(c);
  const db = c.env.DB;
  const school = c.get("school");
  const s = await getStudent(db, Number(c.req.param("id")));
  const b = await body(c);
  const f = readWorkFields(b);
  const schoolYear = int(b.schoolYear, "학년도", 2000, 2100);
  const year = studentYears(s, school).find((y) => y.schoolYear === schoolYear);
  if (!year) throw new HTTPException(400, { message: "이 학생이 재학한 학년도가 아닙니다." });
  const coauthors = await resolveCoauthors(db, f.coauthorCodes, s.user_id, school, true);
  if (f.assignmentId) await checkStaffAssignment(db, f.assignmentId, schoolYear, year.grade);
  await ensureClasses(db, schoolYear, school.settings);
  const classId = await currentClassId(db, s.user_id, schoolYear);
  const created = await db
    .prepare(
      `INSERT INTO works (owner_id, title, description, ai_tools, ai_process, tech_tags,
                          demo_url, github_url, youtube_url, school_year_at_creation, grade_at_creation, class_id_at_creation,
                          assignment_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    )
    .bind(
      s.user_id,
      f.title,
      f.description,
      JSON.stringify(f.aiTools),
      f.aiProcess,
      JSON.stringify(f.techTags),
      f.demoUrl,
      f.githubUrl,
      f.youtubeUrl,
      schoolYear,
      year.grade,
      classId,
      f.assignmentId,
      teacher.id,
    )
    .first<{ id: number }>();
  await db.batch(
    [s.user_id, ...coauthors].map((sid) =>
      db.prepare("INSERT INTO work_members (work_id, student_id) VALUES (?, ?)").bind(created!.id, sid),
    ),
  );
  return c.json({ id: created!.id });
});

/** 교사 수정: 모든 작품 가능, 재승인 없음 */
staffWorkRoutes.put("/works/:id{[0-9]+}", async (c) => {
  requireStaff(c);
  const db = c.env.DB;
  const work = await getWork(db, Number(c.req.param("id")));
  const f = readWorkFields(await body(c));
  const coauthors = await resolveCoauthors(db, f.coauthorCodes, work.owner_id, c.get("school"), true);
  if (f.assignmentId && f.assignmentId !== work.assignment_id) {
    await checkStaffAssignment(db, f.assignmentId, work.school_year_at_creation, work.grade_at_creation);
  }
  await db.batch([
    db
      .prepare(
        `UPDATE works SET title = ?, description = ?, ai_tools = ?, ai_process = ?, tech_tags = ?,
                          demo_url = ?, github_url = ?, youtube_url = ?, assignment_id = ?, updated_at = datetime('now')
          WHERE id = ?`,
      )
      .bind(
        f.title,
        f.description,
        JSON.stringify(f.aiTools),
        f.aiProcess,
        JSON.stringify(f.techTags),
        f.demoUrl,
        f.githubUrl,
        f.youtubeUrl,
        f.assignmentId,
        work.id,
      ),
    db.prepare("DELETE FROM work_members WHERE work_id = ? AND student_id != ?").bind(work.id, work.owner_id),
    ...coauthors.map((sid) => db.prepare("INSERT INTO work_members (work_id, student_id) VALUES (?, ?)").bind(work.id, sid)),
  ]);
  return c.json({ ok: true, resubmitted: false });
});

staffWorkRoutes.post("/works/:id{[0-9]+}/files", async (c) => {
  requireStaff(c);
  checkUploadSize(c);
  const work = await getWork(c.env.DB, Number(c.req.param("id")));
  return c.json(await uploadWorkFile(c, work, false));
});

staffWorkRoutes.delete("/works/:id{[0-9]+}/files/:fileId", async (c) => {
  requireStaff(c);
  const work = await getWork(c.env.DB, Number(c.req.param("id")));
  return c.json(await deleteWorkFile(c, work, c.req.param("fileId"), true));
});

/** 교사가 바로 공개 (작성 중·반려·승인 대기 작품). 필수 항목과 실명 노출 확인은 똑같이 거친다 */
staffWorkRoutes.post("/works/:id{[0-9]+}/publish", async (c) => {
  const teacher = requireStaff(c);
  const db = c.env.DB;
  const work: WorkRow = await getWork(db, Number(c.req.param("id")));
  if (work.status === "approved") throw new HTTPException(400, { message: "이미 공개된 작품입니다." });
  if (!bool((await body(c)).nameExposureChecked)) {
    throw new HTTPException(400, { message: "실명 노출 여부를 확인했다고 체크해 주세요." });
  }
  const missing = await missingForSubmit(db, work);
  if (missing.length) throw new HTTPException(400, { message: `필수 항목을 채워 주세요: ${missing.join(", ")}` });
  await db.batch([
    db
      .prepare("INSERT INTO reviews (work_id, teacher_id, result, reason, name_exposure_checked) VALUES (?, ?, 'approved', NULL, 1)")
      .bind(work.id, teacher.id),
    db
      .prepare(
        `UPDATE works SET status = 'approved', approved_at = datetime('now'),
                          submitted_at = COALESCE(submitted_at, datetime('now')), updated_at = datetime('now')
          WHERE id = ?`,
      )
      .bind(work.id),
  ]);
  return c.json({ ok: true });
});
