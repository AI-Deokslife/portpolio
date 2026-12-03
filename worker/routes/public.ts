import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../env";
import { isStaff } from "../env";
import { publicName } from "../lib/mask";
import { canDownload, getWork, parseList, workDetail, type FileRow } from "../works";
import { contentDisposition } from "../lib/files";

export const publicRoutes = new Hono<AppEnv>();

const PAGE_SIZE = 24;

/** 공개 갤러리: 승인된 작품만. 실명은 절대 내려보내지 않는다(교사 제외). */
publicRoutes.get("/works", async (c) => {
  const user = c.get("user");
  const staff = isStaff(user);
  const cohort = Number(c.req.query("cohort")) || null;
  const grade = Number(c.req.query("grade")) || null;
  const q = (c.req.query("q") ?? "").trim().slice(0, 50);
  const page = Math.max(1, Number(c.req.query("page")) || 1);

  const where = ["w.status = 'approved'"];
  const params: unknown[] = [];
  if (cohort) {
    where.push("s.admission_year = ?");
    params.push(cohort);
  }
  if (grade) {
    where.push("w.grade_at_creation = ?");
    params.push(grade);
  }
  if (q) {
    // 제목·기술·AI 도구로만 검색 (이름 검색 불가)
    where.push("(w.title LIKE ? OR w.tech_tags LIKE ? OR w.ai_tools LIKE ?)");
    const like = `%${q.replace(/[%_]/g, "")}%`;
    params.push(like, like, like);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT w.id, w.title, w.tech_tags, w.ai_tools, w.grade_at_creation, w.school_year_at_creation, w.approved_at,
            s.real_name, s.admission_year, s.student_no,
            (SELECT COUNT(*) - 1 FROM work_members m WHERE m.work_id = w.id) AS coauthors,
            (SELECT f.id FROM work_files f WHERE f.work_id = w.id AND f.kind = 'cover' LIMIT 1) AS cover_id
       FROM works w JOIN students s ON s.user_id = w.owner_id
      WHERE ${where.join(" AND ")}
      ORDER BY w.approved_at DESC, w.id DESC
      LIMIT ? OFFSET ?`,
  )
    .bind(...params, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE)
    .all<{
      id: number;
      title: string;
      tech_tags: string;
      ai_tools: string;
      grade_at_creation: number;
      school_year_at_creation: number;
      approved_at: string;
      real_name: string;
      admission_year: number;
      student_no: number;
      coauthors: number;
      cover_id: string | null;
    }>();

  return c.json({
    page,
    hasMore: results.length > PAGE_SIZE,
    works: results.slice(0, PAGE_SIZE).map((w) => ({
      id: w.id,
      title: w.title,
      techTags: parseList(w.tech_tags),
      aiTools: parseList(w.ai_tools),
      grade: w.grade_at_creation,
      cohort: w.admission_year,
      approvedAt: w.approved_at,
      author: staff ? w.real_name : publicName(w.real_name, w.admission_year, w.student_no),
      coauthors: w.coauthors,
      coverId: w.cover_id,
    })),
  });
});

/** 승인된 작품이 있는 기수 목록 */
publicRoutes.get("/cohorts", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT s.admission_year AS cohort, COUNT(*) AS count
       FROM works w JOIN students s ON s.user_id = w.owner_id
      WHERE w.status = 'approved'
      GROUP BY s.admission_year ORDER BY s.admission_year DESC`,
  ).all<{ cohort: number; count: number }>();
  return c.json({ cohorts: results, programYears: c.get("school").settings.programYears });
});

publicRoutes.get("/works/:id{[0-9]+}", async (c) => {
  const work = await getWork(c.env.DB, Number(c.req.param("id")));
  return c.json({ work: await workDetail(c.env.DB, c.get("user"), work) });
});

/* ---------- 파일 ---------- */

async function loadFile(c: { env: AppEnv["Bindings"] }, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new HTTPException(404, { message: "파일을 찾을 수 없습니다." });
  const file = await c.env.DB.prepare("SELECT * FROM work_files WHERE id = ?").bind(id).first<FileRow>();
  if (!file) throw new HTTPException(404, { message: "파일을 찾을 수 없습니다." });
  return file;
}

const baseHeaders = (file: FileRow) => {
  const h = new Headers();
  h.set("content-type", file.content_type);
  h.set("x-content-type-options", "nosniff");
  h.set("content-security-policy", "default-src 'none'; sandbox");
  h.set("accept-ranges", "bytes");
  return h;
};

/**
 * 보기(재생)용. 승인된 작품의 이미지·영상은 누구나 볼 수 있다.
 * 소스(zip)와 미승인 작품 파일은 제작자·교사만.
 */
publicRoutes.get("/files/:id", async (c) => {
  const file = await loadFile(c, c.req.param("id"));
  const work = await getWork(c.env.DB, file.work_id);
  const allowed =
    (work.status === "approved" && file.kind !== "source") || (await canDownload(c.env.DB, c.get("user"), work));
  if (!allowed) throw new HTTPException(404, { message: "파일을 찾을 수 없습니다." });

  const hasRange = !!c.req.header("range");
  let obj: R2ObjectBody | null;
  try {
    obj = (await c.env.FILES.get(file.r2_key, hasRange ? { range: c.req.raw.headers } : {})) as R2ObjectBody | null;
  } catch {
    return new Response("Range Not Satisfiable", { status: 416 });
  }
  if (!obj) throw new HTTPException(404, { message: "파일을 찾을 수 없습니다." });

  const h = baseHeaders(file);
  h.set("cache-control", "private, max-age=300");
  h.set("content-disposition", contentDisposition("inline", `file.${file.content_type.split("/")[1]}`));
  let status = 200;
  const r = obj.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (hasRange && r) {
    let offset: number;
    let length: number;
    if (r.suffix !== undefined) {
      length = Math.min(r.suffix, obj.size);
      offset = obj.size - length;
    } else {
      offset = r.offset ?? 0;
      length = r.length ?? obj.size - offset;
    }
    h.set("content-range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
    h.set("content-length", String(length));
    status = 206;
  } else {
    h.set("content-length", String(obj.size));
  }
  return new Response(obj.body, { status, headers: h });
});

/** 원본 다운로드: 제작자(공동 제작자 포함)와 교사만 */
publicRoutes.get("/files/:id/download", async (c) => {
  const file = await loadFile(c, c.req.param("id"));
  const work = await getWork(c.env.DB, file.work_id);
  if (!(await canDownload(c.env.DB, c.get("user"), work))) {
    throw new HTTPException(403, { message: "다운로드 권한이 없습니다." });
  }
  const obj = await c.env.FILES.get(file.r2_key);
  if (!obj) throw new HTTPException(404, { message: "파일을 찾을 수 없습니다." });
  const h = baseHeaders(file);
  h.set("cache-control", "private, no-store");
  h.set("content-length", String(obj.size));
  h.set("content-disposition", contentDisposition("attachment", file.original_name));
  return new Response(obj.body, { headers: h });
});
