import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../env";
import { requireAdmin, requireStaff, requireUser } from "../auth";
import { contentDisposition } from "../lib/files";
import { studentCode } from "../lib/mask";
import { safeName, ZIP_MAX_BYTES, zipResponse, type ZipWriter } from "../lib/zip";
import { parseList, type FileRow, type WorkRow } from "../works";

/**
 * 원본 내려받기 · 백업.
 * - 학생 한 명 / 기수 전체 작품 zip (교사)
 * - 내 작품 전체 zip (학생 본인, 졸업생 포함)
 * - 전체 백업 zip: DB 내용(JSON) + 모든 첨부 파일 (최고 관리자)
 * - 작품 목록 CSV (교사, 엑셀용)
 */
export const exportRoutes = new Hono<AppEnv>();

const STATUS_KO: Record<string, string> = { draft: "작성 중", pending: "승인 대기", approved: "공개", rejected: "반려" };
const KIND_KO: Record<string, string> = { cover: "대표이미지", screenshot: "스크린샷", video: "영상", source: "소스코드" };

interface ExportWork extends WorkRow {
  authors: string; // "김민수 (2026-01), 이준 (2026-02)" — 첫 번째가 작품 주인
  owner_code: string;
  assignment_title: string | null;
}

const WORK_SELECT = `
  SELECT w.*,
         (SELECT GROUP_CONCAT(x.label, ', ') FROM (
            SELECT s.real_name || ' (' || s.admission_year || '-' || printf('%02d', s.student_no) || ')' AS label
              FROM work_members m JOIN students s ON s.user_id = m.student_id
             WHERE m.work_id = w.id ORDER BY (m.student_id = w.owner_id) DESC, s.admission_year, s.student_no) x) AS authors,
         (SELECT o.admission_year || '-' || printf('%02d', o.student_no) FROM students o WHERE o.user_id = w.owner_id) AS owner_code,
         (SELECT a.title FROM assignments a WHERE a.id = w.assignment_id) AS assignment_title
    FROM works w`;

function infoText(w: ExportWork): string {
  const lines = [
    `제목: ${w.title}`,
    `제작: ${w.authors}`,
    `학년도·학년: ${w.school_year_at_creation}학년도 ${w.grade_at_creation}학년`,
    `상태: ${STATUS_KO[w.status] ?? w.status}${w.approved_at ? ` (공개일 ${w.approved_at.slice(0, 10)})` : ""}`,
    w.assignment_title ? `과제: ${w.assignment_title}` : null,
    `사용 AI 도구: ${parseList(w.ai_tools).join(", ")}`,
    `사용 기술: ${parseList(w.tech_tags).join(", ")}`,
    w.demo_url ? `실행 링크: ${w.demo_url}` : null,
    w.youtube_url ? `영상 링크: ${w.youtube_url}` : null,
    w.github_url ? `GitHub: ${w.github_url}` : null,
    "",
    "[작품 설명]",
    w.description,
    "",
    "[AI 활용 과정]",
    w.ai_process,
    "",
  ];
  return lines.filter((l) => l !== null).join("\r\n");
}

async function loadFiles(db: D1Database, workIds: number[]): Promise<Map<number, FileRow[]>> {
  const map = new Map<number, FileRow[]>();
  // D1은 한 쿼리의 변수 개수에 제한이 있어 나눠서 조회
  for (let i = 0; i < workIds.length; i += 90) {
    const chunk = workIds.slice(i, i + 90);
    const { results } = await db
      .prepare(`SELECT * FROM work_files WHERE work_id IN (${chunk.map(() => "?").join(",")}) ORDER BY kind, created_at`)
      .bind(...chunk)
      .all<FileRow>();
    for (const f of results) map.set(f.work_id, [...(map.get(f.work_id) ?? []), f]);
  }
  return map;
}

function checkTotal(files: Map<number, FileRow[]>) {
  let total = 0;
  for (const list of files.values()) for (const f of list) total += f.size;
  if (total > ZIP_MAX_BYTES) {
    throw new HTTPException(400, { message: "파일이 너무 많아 한 번에 받을 수 없습니다 (3.5GB 초과). 학생별로 나눠 받아 주세요." });
  }
}

/** 작품마다 폴더 하나: 작품정보.txt + 첨부 파일 */
async function addWorks(env: AppEnv["Bindings"], zip: ZipWriter, works: ExportWork[], files: Map<number, FileRow[]>, prefix = "") {
  for (const w of works) {
    const dir = `${prefix}${w.school_year_at_creation}_${w.grade_at_creation}학년_${safeName(w.title, 40)}_${w.id}/`;
    await zip.add(`${dir}작품정보.txt`, "﻿" + infoText(w));
    const counter: Record<string, number> = {};
    for (const f of files.get(w.id) ?? []) {
      const obj = await env.FILES.get(f.r2_key);
      if (!obj) continue;
      counter[f.kind] = (counter[f.kind] ?? 0) + 1;
      const label = KIND_KO[f.kind] + (f.kind === "screenshot" ? `${counter[f.kind]}` : "");
      await zip.add(`${dir}${label}_${safeName(f.original_name, 80)}`, obj.body);
    }
  }
}

const zipName = (s: string) => `${s}.zip`;

/** 학생 한 명의 작품 전체 (공동 제작 포함). 교사용 */
exportRoutes.get("/admin/export/students/:id{[0-9]+}", async (c) => {
  requireStaff(c);
  const db = c.env.DB;
  const s = await db
    .prepare("SELECT real_name, admission_year, student_no FROM students WHERE user_id = ?")
    .bind(Number(c.req.param("id")))
    .first<{ real_name: string; admission_year: number; student_no: number }>();
  if (!s) throw new HTTPException(404, { message: "학생을 찾을 수 없습니다." });
  const onlyApproved = c.req.query("all") !== "1";
  const { results } = await db
    .prepare(
      `${WORK_SELECT} WHERE w.id IN (SELECT work_id FROM work_members WHERE student_id = ?) ${onlyApproved ? "AND w.status = 'approved'" : ""}
       ORDER BY w.school_year_at_creation, w.id`,
    )
    .bind(Number(c.req.param("id")))
    .all<ExportWork>();
  if (!results.length) throw new HTTPException(404, { message: "받을 작품이 없습니다." });
  const files = await loadFiles(db, results.map((w) => w.id));
  checkTotal(files);
  const code = studentCode(s.admission_year, s.student_no);
  const name = zipName(`${code}_${safeName(s.real_name, 20)}_작품`);
  return zipResponse(c.executionCtx, name, contentDisposition("attachment", name, `works_${code}.zip`), (zip) => addWorks(c.env, zip, results, files));
});

/** 기수 전체 (작품 주인 기준, 학생별 폴더). 교사용 */
exportRoutes.get("/admin/export/cohorts/:year{[0-9]{4}}", async (c) => {
  requireStaff(c);
  const db = c.env.DB;
  const year = Number(c.req.param("year"));
  const onlyApproved = c.req.query("all") !== "1";
  const { results } = await db
    .prepare(
      `${WORK_SELECT} JOIN students os ON os.user_id = w.owner_id
       WHERE os.admission_year = ? ${onlyApproved ? "AND w.status = 'approved'" : ""}
       ORDER BY os.student_no, w.school_year_at_creation, w.id`,
    )
    .bind(year)
    .all<ExportWork>();
  if (!results.length) throw new HTTPException(404, { message: "받을 작품이 없습니다." });
  const files = await loadFiles(db, results.map((w) => w.id));
  checkTotal(files);
  const owners = new Map<number, string>();
  const { results: names } = await db
    .prepare("SELECT user_id, real_name, admission_year, student_no FROM students WHERE admission_year = ?")
    .bind(year)
    .all<{ user_id: number; real_name: string; admission_year: number; student_no: number }>();
  for (const s of names) owners.set(s.user_id, `${studentCode(s.admission_year, s.student_no)}_${safeName(s.real_name, 20)}/`);
  const name = zipName(`${year}학번_작품${onlyApproved ? "" : "_전체상태"}`);
  return zipResponse(c.executionCtx, name, contentDisposition("attachment", name, `works_cohort_${year}.zip`), async (zip) => {
    for (const w of results) await addWorks(c.env, zip, [w], files, owners.get(w.owner_id) ?? `${w.owner_code}/`);
  });
});

/** 내 작품 전체 (학생 본인, 졸업생 포함 — 모든 상태) */
exportRoutes.get("/me/export", async (c) => {
  const user = requireUser(c);
  if (user.role !== "student" || !user.student) throw new HTTPException(403, { message: "학생만 사용할 수 있습니다." });
  const db = c.env.DB;
  const { results } = await db
    .prepare(`${WORK_SELECT} WHERE w.id IN (SELECT work_id FROM work_members WHERE student_id = ?) ORDER BY w.school_year_at_creation, w.id`)
    .bind(user.id)
    .all<ExportWork>();
  if (!results.length) throw new HTTPException(404, { message: "받을 작품이 없습니다." });
  const files = await loadFiles(db, results.map((w) => w.id));
  checkTotal(files);
  const name = zipName(`${user.student.code}_내작품`);
  return zipResponse(c.executionCtx, name, contentDisposition("attachment", name, `my_works_${user.student.code}.zip`), (zip) => addWorks(c.env, zip, results, files));
});

/** 작품 목록 CSV (엑셀에서 바로 열림). 교사용, 실명 포함 */
exportRoutes.get("/admin/export/works.csv", async (c) => {
  requireStaff(c);
  const year = Number(c.req.query("year")) || null;
  const { results } = await c.env.DB.prepare(
    `${WORK_SELECT} ${year ? "WHERE w.school_year_at_creation = ?" : ""} ORDER BY w.school_year_at_creation DESC, owner_code, w.id`,
  )
    .bind(...(year ? [year] : []))
    .all<ExportWork>();
  const esc = (v: unknown) => {
    const s = v == null ? "" : String(v);
    // 엑셀 수식 실행 방지
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const header = ["번호", "제목", "제작자", "학년도", "학년", "상태", "과제", "AI 도구", "기술", "등록일", "공개일", "실행 링크", "영상 링크", "GitHub"];
  const rows = results.map((w) =>
    [
      w.id,
      w.title,
      w.authors,
      w.school_year_at_creation,
      w.grade_at_creation,
      STATUS_KO[w.status],
      w.assignment_title,
      parseList(w.ai_tools).join(", "),
      parseList(w.tech_tags).join(", "),
      w.created_at.slice(0, 10),
      w.approved_at?.slice(0, 10),
      w.demo_url,
      w.youtube_url,
      w.github_url,
    ]
      .map(esc)
      .join(","),
  );
  const name = `작품목록${year ? `_${year}학년도` : ""}.csv`;
  return new Response("﻿" + [header.join(","), ...rows].join("\r\n"), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": contentDisposition("attachment", name, `works${year ? `_${year}` : ""}.csv`) },
  });
});

/** 백업에 넣는 표. 세션·로그인 시도는 빼고, 비밀번호는 해시도 넣지 않는다 */
const BACKUP_TABLES: { table: string; columns?: string }[] = [
  { table: "users", columns: "id, login_id, role, is_active, created_at" },
  { table: "teachers" },
  { table: "students" },
  { table: "classes" },
  { table: "class_members" },
  { table: "class_teachers" },
  { table: "assignments" },
  { table: "works" },
  { table: "work_members" },
  { table: "work_files" },
  { table: "reviews" },
  { table: "collections" },
  { table: "collection_items" },
  { table: "settings" },
];

/** 백업 크기 미리 보기 */
exportRoutes.get("/admin/backup/info", async (c) => {
  requireAdmin(c);
  const r = await c.env.DB.prepare("SELECT COUNT(*) AS files, COALESCE(SUM(size), 0) AS bytes FROM work_files").first<{ files: number; bytes: number }>();
  const w = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM works").first<{ n: number }>();
  return c.json({ works: w?.n ?? 0, files: r?.files ?? 0, bytes: r?.bytes ?? 0, maxBytes: ZIP_MAX_BYTES });
});

/**
 * 전체 백업 (최고 관리자). ?files=0 이면 DB 내용만.
 * 첨부 파일은 R2 저장 경로 그대로 files/ 아래에 넣어, work_files.r2_key 와 짝이 맞는다.
 */
exportRoutes.get("/admin/backup", async (c) => {
  requireAdmin(c);
  const db = c.env.DB;
  const withFiles = c.req.query("files") !== "0";
  const data: Record<string, unknown[]> = {};
  for (const { table, columns } of BACKUP_TABLES) {
    data[table] = (await db.prepare(`SELECT ${columns ?? "*"} FROM ${table}`).all()).results;
  }
  const files = data.work_files as FileRow[];
  const total = files.reduce((n, f) => n + f.size, 0);
  if (withFiles && total > ZIP_MAX_BYTES) {
    throw new HTTPException(400, { message: "첨부 파일이 3.5GB를 넘어 한 번에 백업할 수 없습니다. 'DB만' 백업과 기수별 내려받기를 이용하세요." });
  }
  const stamp = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 16).replace(/[-:T]/g, "").replace(/^(\d{8})/, "$1_");
  const name = `백업_${stamp}${withFiles ? "" : "_DB만"}.zip`;
  const readme = [
    "은평메디텍고등학교 스마트AI과 작품 아카이브 백업",
    `만든 시각(KST): ${stamp}`,
    `작품 ${(data.works as unknown[]).length}개, 첨부 파일 ${files.length}개${withFiles ? "" : " (이 백업에는 파일 없음)"}`,
    "",
    "- data/표이름.json : 데이터베이스 내용 (비밀번호·로그인 세션은 보안상 들어 있지 않음)",
    "- files/ : 첨부 파일 원본. 경로가 data/work_files.json 의 r2_key 와 같습니다.",
    "- 복원이 필요하면 이 zip을 보관해 두었다가 개발자에게 전달하세요. 복원 후에는 모든 계정의 비밀번호를 초기화해야 합니다.",
    "- 데이터베이스는 Cloudflare D1 Time Travel 로 최근 30일 안의 시점으로도 되돌릴 수 있습니다.",
    "",
  ].join("\r\n");
  return zipResponse(c.executionCtx, name, contentDisposition("attachment", name, `backup_${stamp}${withFiles ? "" : "_db"}.zip`), async (zip) => {
    await zip.add("README.txt", "﻿" + readme);
    for (const [table, rows] of Object.entries(data)) await zip.add(`data/${table}.json`, JSON.stringify(rows, null, 1));
    if (!withFiles) return;
    for (const f of files) {
      const obj = await c.env.FILES.get(f.r2_key);
      if (obj) await zip.add(`files/${f.r2_key}`, obj.body);
    }
  });
});
