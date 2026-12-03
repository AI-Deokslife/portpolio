import { HTTPException } from "hono/http-exception";
import type { CurrentUser } from "./env";
import { isStaff } from "./env";
import { publicName, studentCode } from "./lib/mask";

export type WorkStatus = "draft" | "pending" | "approved" | "rejected";

export interface WorkRow {
  id: number;
  owner_id: number;
  title: string;
  description: string;
  ai_tools: string;
  ai_process: string;
  tech_tags: string;
  demo_url: string | null;
  github_url: string | null;
  youtube_url: string | null;
  status: WorkStatus;
  school_year_at_creation: number;
  grade_at_creation: number;
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
  approved_at: string | null;
  assignment_id: number | null;
  created_by: number | null;
}

export interface FileRow {
  id: string;
  work_id: number;
  r2_key: string;
  kind: "cover" | "screenshot" | "video" | "source";
  original_name: string;
  content_type: string;
  size: number;
  created_at: string;
}

interface AuthorRow {
  student_id: number;
  real_name: string;
  admission_year: number;
  student_no: number;
}

export const parseList = (s: string): string[] => {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export async function getWork(db: D1Database, id: number): Promise<WorkRow> {
  const w = await db.prepare("SELECT * FROM works WHERE id = ?").bind(id).first<WorkRow>();
  if (!w) throw new HTTPException(404, { message: "작품을 찾을 수 없습니다." });
  return w;
}

export async function isMember(db: D1Database, workId: number, userId: number): Promise<boolean> {
  const r = await db
    .prepare("SELECT 1 FROM work_members WHERE work_id = ? AND student_id = ?")
    .bind(workId, userId)
    .first();
  return !!r;
}

/** 원본 다운로드 권한: 작품 제작자(공동 제작자 포함)와 교사 */
export async function canDownload(db: D1Database, user: CurrentUser | null, work: WorkRow): Promise<boolean> {
  if (!user || user.mustChangePassword) return false;
  if (isStaff(user)) return true;
  return user.id === work.owner_id || (await isMember(db, work.id, user.id));
}

/** 소유 학생 본인(재학 중)인지 확인하고 작품을 돌려준다 */
export async function getOwnWork(db: D1Database, user: CurrentUser, id: number): Promise<WorkRow> {
  const w = await getWork(db, id);
  if (w.owner_id !== user.id) throw new HTTPException(404, { message: "작품을 찾을 수 없습니다." });
  return w;
}

export async function workDetail(db: D1Database, user: CurrentUser | null, work: WorkRow) {
  const staff = isStaff(user);
  const download = await canDownload(db, user, work);
  if (work.status !== "approved" && !download) {
    throw new HTTPException(404, { message: "작품을 찾을 수 없습니다." });
  }

  const [{ results: authors }, { results: files }] = await Promise.all([
    db
      .prepare(
        `SELECT m.student_id, s.real_name, s.admission_year, s.student_no
           FROM work_members m JOIN students s ON s.user_id = m.student_id
          WHERE m.work_id = ?
          ORDER BY (m.student_id = ?) DESC, s.admission_year, s.student_no`,
      )
      .bind(work.id, work.owner_id)
      .all<AuthorRow>(),
    db
      .prepare("SELECT * FROM work_files WHERE work_id = ? ORDER BY kind, created_at")
      .bind(work.id)
      .all<FileRow>(),
  ]);

  const assignment = work.assignment_id
    ? await db.prepare("SELECT id, title FROM assignments WHERE id = ?").bind(work.assignment_id).first<{ id: number; title: string }>()
    : null;

  const createdBy =
    work.created_by && download
      ? ((await db.prepare("SELECT name FROM teachers WHERE user_id = ?").bind(work.created_by).first<{ name: string }>())?.name ?? "교사")
      : null;

  const review = download
    ? await db
        .prepare(
          `SELECT r.result, r.reason, r.created_at, t.name AS teacher_name
             FROM reviews r LEFT JOIN teachers t ON t.user_id = r.teacher_id
            WHERE r.work_id = ? ORDER BY r.id DESC LIMIT 1`,
        )
        .bind(work.id)
        .first()
    : null;

  return {
    id: work.id,
    title: work.title,
    description: work.description,
    aiTools: parseList(work.ai_tools),
    aiProcess: work.ai_process,
    techTags: parseList(work.tech_tags),
    demoUrl: work.demo_url,
    youtubeUrl: work.youtube_url,
    githubUrl: download ? work.github_url : null,
    status: work.status,
    schoolYear: work.school_year_at_creation,
    grade: work.grade_at_creation,
    createdAt: work.created_at,
    approvedAt: work.approved_at,
    authors: authors.map((a) => ({
      code: studentCode(a.admission_year, a.student_no),
      name: staff || a.student_id === user?.id ? a.real_name : publicName(a.real_name, a.admission_year, a.student_no),
      isOwner: a.student_id === work.owner_id,
    })),
    files: files
      .filter((f) => download || f.kind !== "source")
      .map((f) => ({
        id: f.id,
        kind: f.kind,
        size: f.size,
        contentType: f.content_type,
        originalName: download ? f.original_name : null,
      })),
    hasSource: files.some((f) => f.kind === "source"),
    canDownload: download,
    canEdit: !!user?.student?.canWrite && user.id === work.owner_id,
    canStaffEdit: staff,
    createdByTeacher: createdBy,
    assignment,
    review,
  };
}

/** 제출 전 필수 항목 확인 */
export async function missingForSubmit(db: D1Database, work: WorkRow): Promise<string[]> {
  const missing: string[] = [];
  if (!work.title.trim()) missing.push("제목");
  if (!work.description.trim()) missing.push("작품 설명");
  if (parseList(work.ai_tools).length === 0) missing.push("사용 AI 도구");
  if (!work.ai_process.trim()) missing.push("AI 활용 과정");
  if (parseList(work.tech_tags).length === 0) missing.push("사용 기술");
  const cover = await db
    .prepare("SELECT 1 FROM work_files WHERE work_id = ? AND kind = 'cover'")
    .bind(work.id)
    .first();
  if (!cover) missing.push("대표 이미지");
  return missing;
}

/** 승인된 작품의 파일·링크가 바뀌면 다시 승인 대기로 */
export async function markResubmitIfApproved(db: D1Database, work: WorkRow): Promise<boolean> {
  if (work.status !== "approved") return false;
  await db
    .prepare("UPDATE works SET status = 'pending', submitted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?")
    .bind(work.id)
    .run();
  return true;
}
