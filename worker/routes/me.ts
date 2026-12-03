import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../env";
import { requireStudentWriter, requireUser } from "../auth";
import { body, int, optStr, optUrl, str, strList } from "../lib/validate";
import { checkFile, isFileKind, MAX_FILE_SIZE, MAX_PER_KIND } from "../lib/files";
import { getOwnWork, markResubmitIfApproved, missingForSubmit, type FileRow, type WorkRow } from "../works";
import { currentClassId, ensureClasses } from "../classes";
import { publicName, studentCode } from "../lib/mask";
import { studentStanding, type StatusOverride } from "../lib/school";
import type { SchoolContext } from "../env";
import { checkAssignment } from "./assignments";

export const meRoutes = new Hono<AppEnv>();

/** 내 작품 목록 (모든 상태). 졸업생도 볼 수 있다. */
meRoutes.get("/works", async (c) => {
  const user = requireUser(c);
  if (user.role !== "student") return c.json({ works: [] });
  const { results } = await c.env.DB.prepare(
    `SELECT w.id, w.title, w.status, w.grade_at_creation, w.updated_at, w.approved_at, (w.owner_id = ?) AS is_owner,
            (SELECT f.id FROM work_files f WHERE f.work_id = w.id AND f.kind = 'cover' LIMIT 1) AS cover_id,
            (SELECT r.reason FROM reviews r WHERE r.work_id = w.id ORDER BY r.id DESC LIMIT 1) AS last_reason
       FROM works w JOIN work_members m ON m.work_id = w.id
      WHERE m.student_id = ?
      ORDER BY w.updated_at DESC`,
  )
    .bind(user.id, user.id)
    .all<{
      id: number;
      title: string;
      status: string;
      grade_at_creation: number;
      updated_at: string;
      approved_at: string | null;
      is_owner: number;
      cover_id: string | null;
      last_reason: string | null;
    }>();
  return c.json({
    works: results.map((w) => ({
      id: w.id,
      title: w.title,
      status: w.status,
      grade: w.grade_at_creation,
      updatedAt: w.updated_at,
      approvedAt: w.approved_at,
      isOwner: !!w.is_owner,
      coverId: w.cover_id,
      rejectReason: w.status === "rejected" ? w.last_reason : null,
    })),
  });
});

export function readWorkFields(b: Record<string, unknown>) {
  return {
    title: str(b.title, "제목", { max: 100 }),
    description: optStr(b.description, "작품 설명", 5000),
    aiTools: strList(b.aiTools, "사용 AI 도구", 10),
    aiProcess: optStr(b.aiProcess, "AI 활용 과정", 5000),
    techTags: strList(b.techTags, "사용 기술", 15),
    demoUrl: optUrl(b.demoUrl, "실행 링크"),
    githubUrl: optUrl(b.githubUrl, "GitHub 링크"),
    youtubeUrl: optUrl(b.youtubeUrl, "영상 링크"),
    coauthorCodes: strList(b.coauthorCodes, "공동 제작자", 5, 10),
    assignmentId: b.assignmentId == null || b.assignmentId === "" ? null : int(b.assignmentId, "과제", 1, Number.MAX_SAFE_INTEGER),
  };
}

const CODE = /^(\d{4})-(\d{1,3})$/;

interface CodeStudent {
  user_id: number;
  real_name: string;
  admission_year: number;
  student_no: number;
  base_admission_year: number;
  status_override: StatusOverride;
  is_active: number;
}

export async function findByCode(db: D1Database, code: string): Promise<CodeStudent | null> {
  const m = code.match(CODE);
  if (!m) return null;
  return db
    .prepare(
      `SELECT s.user_id, s.real_name, s.admission_year, s.student_no, s.base_admission_year, s.status_override, u.is_active
         FROM students s JOIN users u ON u.id = s.user_id
        WHERE s.admission_year = ? AND s.student_no = ?`,
    )
    .bind(Number(m[1]), Number(m[2]))
    .first<CodeStudent>();
}

/**
 * 공동 제작자 학생코드 → 학생 ID. 학생이 넣을 때는 재학 중인 다른 학생만 가능.
 * 교사가 넣을 때(anyStatus)는 졸업생 등 상태와 관계없이 가능 (지난 작품 아카이브용).
 */
export async function resolveCoauthors(
  db: D1Database,
  codes: string[],
  ownerId: number,
  school: SchoolContext,
  anyStatus = false,
): Promise<number[]> {
  const ids: number[] = [];
  for (const code of codes) {
    const s = await findByCode(db, code);
    if (!s || (!s.is_active && !anyStatus)) throw new HTTPException(400, { message: `학생코드 ${code}에 해당하는 학생이 없습니다.` });
    if (s.user_id === ownerId) throw new HTTPException(400, { message: "작품 주인은 공동 제작자로 넣을 수 없습니다." });
    const st = studentStanding(s.base_admission_year, s.status_override, school.schoolYear, school.settings);
    if (!anyStatus && st.status !== "enrolled") throw new HTTPException(400, { message: `${code} 학생은 재학 중이 아닙니다.` });
    if (!ids.includes(s.user_id)) ids.push(s.user_id);
  }
  return ids;
}

/** 공동 제작자 입력 확인용: 학생코드로 마스킹된 이름만 알려 준다 */
meRoutes.get("/lookup/:code", async (c) => {
  const user = requireStudentWriter(c);
  const code = c.req.param("code");
  const s = await findByCode(c.env.DB, code);
  if (!s || !s.is_active) throw new HTTPException(404, { message: "해당 학생코드가 없습니다." });
  if (s.user_id === user.id) throw new HTTPException(400, { message: "본인 학생코드입니다." });
  const school = c.get("school");
  const st = studentStanding(s.base_admission_year, s.status_override, school.schoolYear, school.settings);
  if (st.status !== "enrolled") throw new HTTPException(400, { message: "재학 중인 학생만 넣을 수 있습니다." });
  return c.json({ code: studentCode(s.admission_year, s.student_no), name: publicName(s.real_name, s.admission_year, s.student_no) });
});

meRoutes.post("/works", async (c) => {
  const user = requireStudentWriter(c);
  const f = readWorkFields(await body(c));
  const school = c.get("school");
  const { schoolYear } = school;
  const coauthors = await resolveCoauthors(c.env.DB, f.coauthorCodes, user.id, school);
  if (f.assignmentId) await checkAssignment(c.env.DB, f.assignmentId, user.student!.grade, school);
  await ensureClasses(c.env.DB, schoolYear, school.settings);
  const classId = await currentClassId(c.env.DB, user.id, schoolYear);
  const created = await c.env.DB.prepare(
    `INSERT INTO works (owner_id, title, description, ai_tools, ai_process, tech_tags,
                        demo_url, github_url, youtube_url, school_year_at_creation, grade_at_creation, class_id_at_creation,
                        assignment_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  )
    .bind(
      user.id,
      f.title,
      f.description,
      JSON.stringify(f.aiTools),
      f.aiProcess,
      JSON.stringify(f.techTags),
      f.demoUrl,
      f.githubUrl,
      f.youtubeUrl,
      schoolYear,
      user.student!.grade,
      classId,
      f.assignmentId,
    )
    .first<{ id: number }>();
  await c.env.DB.batch(
    [user.id, ...coauthors].map((sid) =>
      c.env.DB.prepare("INSERT INTO work_members (work_id, student_id) VALUES (?, ?)").bind(created!.id, sid),
    ),
  );
  return c.json({ id: created!.id });
});

/**
 * 수정: 글 내용은 바로 반영.
 * 이미 승인된 작품의 링크나 공동 제작자가 바뀌면 다시 승인 대기로 돌아간다.
 */
meRoutes.put("/works/:id{[0-9]+}", async (c) => {
  const user = requireStudentWriter(c);
  const work = await getOwnWork(c.env.DB, user, Number(c.req.param("id")));
  const f = readWorkFields(await body(c));
  const coauthors = await resolveCoauthors(c.env.DB, f.coauthorCodes, user.id, c.get("school"));
  const currentAssignment = (await c.env.DB.prepare("SELECT assignment_id FROM works WHERE id = ?").bind(work.id).first<{ assignment_id: number | null }>())?.assignment_id ?? null;
  // 바뀔 때만 확인 (이미 연결된 과제는 마감되어도 유지)
  if (f.assignmentId && f.assignmentId !== currentAssignment) {
    await checkAssignment(c.env.DB, f.assignmentId, user.student!.grade, c.get("school"));
  }
  const { results: current } = await c.env.DB.prepare(
    "SELECT student_id FROM work_members WHERE work_id = ? AND student_id != ?",
  )
    .bind(work.id, user.id)
    .all<{ student_id: number }>();
  const before = current.map((r) => r.student_id).sort();
  const membersChanged = JSON.stringify(before) !== JSON.stringify([...coauthors].sort());
  await c.env.DB.prepare(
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
    )
    .run();
  if (membersChanged) {
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM work_members WHERE work_id = ? AND student_id != ?").bind(work.id, user.id),
      ...coauthors.map((sid) =>
        c.env.DB.prepare("INSERT INTO work_members (work_id, student_id) VALUES (?, ?)").bind(work.id, sid),
      ),
    ]);
  }
  const linksChanged =
    f.demoUrl !== work.demo_url || f.githubUrl !== work.github_url || f.youtubeUrl !== work.youtube_url;
  const resubmitted = linksChanged || membersChanged ? await markResubmitIfApproved(c.env.DB, work) : false;
  return c.json({ ok: true, resubmitted });
});

meRoutes.delete("/works/:id{[0-9]+}", async (c) => {
  const user = requireStudentWriter(c);
  const work = await getOwnWork(c.env.DB, user, Number(c.req.param("id")));
  if (work.status === "approved") {
    throw new HTTPException(400, { message: "승인된 작품은 삭제할 수 없습니다. 선생님께 요청하세요." });
  }
  await deleteWork(c.env, work.id);
  return c.json({ ok: true });
});

export async function deleteWork(env: AppEnv["Bindings"], workId: number) {
  const { results } = await env.DB.prepare("SELECT r2_key FROM work_files WHERE work_id = ?")
    .bind(workId)
    .all<{ r2_key: string }>();
  if (results.length) await env.FILES.delete(results.map((r) => r.r2_key));
  await env.DB.prepare("DELETE FROM works WHERE id = ?").bind(workId).run();
}

/** 승인 요청 */
meRoutes.post("/works/:id{[0-9]+}/submit", async (c) => {
  const user = requireStudentWriter(c);
  const work = await getOwnWork(c.env.DB, user, Number(c.req.param("id")));
  if (work.status !== "draft" && work.status !== "rejected") {
    throw new HTTPException(400, { message: "작성 중이거나 반려된 작품만 승인 요청할 수 있습니다." });
  }
  const missing = await missingForSubmit(c.env.DB, work);
  if (missing.length) throw new HTTPException(400, { message: `필수 항목을 채워 주세요: ${missing.join(", ")}` });
  await c.env.DB.prepare(
    "UPDATE works SET status = 'pending', submitted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
  )
    .bind(work.id)
    .run();
  return c.json({ ok: true });
});

/** 승인 요청 취소 (다시 작성 중으로) */
meRoutes.post("/works/:id{[0-9]+}/withdraw", async (c) => {
  const user = requireStudentWriter(c);
  const work = await getOwnWork(c.env.DB, user, Number(c.req.param("id")));
  if (work.status !== "pending" || work.approved_at) {
    throw new HTTPException(400, { message: "처음 승인 요청한 작품만 취소할 수 있습니다." });
  }
  await c.env.DB.prepare("UPDATE works SET status = 'draft', updated_at = datetime('now') WHERE id = ?")
    .bind(work.id)
    .run();
  return c.json({ ok: true });
});

/* ---------- 첨부 파일 ---------- */

meRoutes.post("/works/:id{[0-9]+}/files", async (c) => {
  const user = requireStudentWriter(c);
  checkUploadSize(c);
  const work = await getOwnWork(c.env.DB, user, Number(c.req.param("id")));
  return c.json(await uploadWorkFile(c, work, true));
});

meRoutes.delete("/works/:id{[0-9]+}/files/:fileId", async (c) => {
  const user = requireStudentWriter(c);
  const work = await getOwnWork(c.env.DB, user, Number(c.req.param("id")));
  return c.json(await deleteWorkFile(c, work, c.req.param("fileId"), false));
});

export function checkUploadSize(c: Context<AppEnv>) {
  const len = Number(c.req.header("content-length") ?? 0);
  if (len > MAX_FILE_SIZE + 64 * 1024) throw new HTTPException(413, { message: "파일은 20MB 이하만 올릴 수 있습니다." });
}

/** 첨부 파일 올리기. resubmit=true면 공개된 작품은 다시 승인 대기로 (학생 수정) */
export async function uploadWorkFile(c: Context<AppEnv>, work: WorkRow, resubmit: boolean) {
  const form = await c.req.parseBody();
  const kind = form.kind;
  const file = form.file;
  if (!isFileKind(kind)) throw new HTTPException(400, { message: "파일 종류가 올바르지 않습니다." });
  if (!(file instanceof File)) throw new HTTPException(400, { message: "파일을 선택해 주세요." });

  const buf = new Uint8Array(await file.arrayBuffer());
  const check = checkFile(kind, file.name, buf.byteLength, buf.subarray(0, 16));
  if (!check.ok) throw new HTTPException(400, { message: check.error });

  const { results: existing } = await c.env.DB.prepare("SELECT * FROM work_files WHERE work_id = ? AND kind = ?")
    .bind(work.id, kind)
    .all<FileRow>();
  const max = MAX_PER_KIND[kind];
  // 1개만 허용되는 항목(대표 이미지·영상·소스)은 새 파일로 교체
  const replace = max === 1 ? existing : [];
  if (max > 1 && existing.length >= max) {
    throw new HTTPException(400, { message: `이 항목은 ${max}개까지 올릴 수 있습니다.` });
  }

  const id = crypto.randomUUID();
  const key = `works/${work.id}/${id}`; // 파일 이름(실명 노출 가능)은 저장 경로에 쓰지 않는다
  await c.env.FILES.put(key, buf, { httpMetadata: { contentType: check.mime } });
  const originalName = file.name.slice(0, 200) || "file";
  await c.env.DB.batch([
    ...replace.map((r) => c.env.DB.prepare("DELETE FROM work_files WHERE id = ?").bind(r.id)),
    c.env.DB.prepare(
      "INSERT INTO work_files (id, work_id, r2_key, kind, original_name, content_type, size) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, work.id, key, kind, originalName, check.mime, buf.byteLength),
    c.env.DB.prepare("UPDATE works SET updated_at = datetime('now') WHERE id = ?").bind(work.id),
  ]);
  if (replace.length) await c.env.FILES.delete(replace.map((r) => r.r2_key));
  const resubmitted = resubmit ? await markResubmitIfApproved(c.env.DB, work) : false;
  return { id, resubmitted };
}

/** 첨부 파일 삭제. staff=true면 교사 수정(재승인 없음, 대표 이미지 삭제 제한 없음) */
export async function deleteWorkFile(c: Context<AppEnv>, work: WorkRow, fileId: string, staff: boolean) {
  const file = await c.env.DB.prepare("SELECT * FROM work_files WHERE id = ? AND work_id = ?")
    .bind(fileId, work.id)
    .first<FileRow>();
  if (!file) throw new HTTPException(404, { message: "파일을 찾을 수 없습니다." });
  if (!staff && file.kind === "cover" && work.status !== "draft" && work.status !== "rejected") {
    throw new HTTPException(400, { message: "대표 이미지는 삭제 대신 새 이미지로 교체해 주세요." });
  }
  if (staff && file.kind === "cover" && work.status === "approved") {
    throw new HTTPException(400, { message: "공개 중인 작품의 대표 이미지는 삭제 대신 교체해 주세요." });
  }
  await c.env.DB.prepare("DELETE FROM work_files WHERE id = ?").bind(file.id).run();
  await c.env.FILES.delete(file.r2_key);
  const resubmitted = staff ? false : await markResubmitIfApproved(c.env.DB, work);
  return { ok: true, resubmitted };
}
