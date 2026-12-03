import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv, CurrentUser } from "../env";
import { isStaff } from "../env";
import { publicName, studentCode } from "../lib/mask";
import { studentStanding, type SchoolSettings, type StatusOverride } from "../lib/school";
import { parseList } from "../works";

export const archiveRoutes = new Hono<AppEnv>();

/** 기수(입학년도) 전체의 상태. 개별 학생 예외(유급 등)와 무관하게 기수 기준 */
function cohortStanding(cohort: number, schoolYear: number, settings: SchoolSettings) {
  return studentStanding(cohort, "auto", schoolYear, settings);
}

export interface CardRow {
  id: number;
  title: string;
  tech_tags: string;
  ai_tools: string;
  grade_at_creation: number;
  approved_at: string;
  real_name: string;
  admission_year: number;
  student_no: number;
  coauthors: number;
  cover_id: string | null;
}

export const CARD_SELECT = `
  SELECT w.id, w.title, w.tech_tags, w.ai_tools, w.grade_at_creation, w.approved_at,
         s.real_name, s.admission_year, s.student_no,
         (SELECT COUNT(*) - 1 FROM work_members m WHERE m.work_id = w.id) AS coauthors,
         (SELECT f.id FROM work_files f WHERE f.work_id = w.id AND f.kind = 'cover' LIMIT 1) AS cover_id
    FROM works w JOIN students s ON s.user_id = w.owner_id`;

export const toCard = (w: CardRow, staff: boolean) => ({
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
});

/** 기수관 목록 */
archiveRoutes.get("/cohorts", async (c) => {
  const { settings, schoolYear } = c.get("school");
  const { results } = await c.env.DB.prepare(
    `SELECT s.admission_year AS cohort,
            COUNT(DISTINCT w.id) AS count,
            COUNT(DISTINCT m.student_id) AS students
       FROM works w
       JOIN work_members m ON m.work_id = w.id
       JOIN students s ON s.user_id = m.student_id
      WHERE w.status = 'approved'
      GROUP BY s.admission_year ORDER BY s.admission_year DESC`,
  ).all<{ cohort: number; count: number; students: number }>();
  return c.json({
    programYears: settings.programYears,
    schoolYear,
    cohorts: results.map((r) => ({ ...r, ...cohortStanding(r.cohort, schoolYear, settings) })),
  });
});

/** 기수 페이지: 작품이 공개된 학생 목록 + 작품 */
archiveRoutes.get("/cohorts/:year{[0-9]{4}}", async (c) => {
  const staff = isStaff(c.get("user"));
  const { settings, schoolYear } = c.get("school");
  const year = Number(c.req.param("year"));

  const { results: students } = await c.env.DB.prepare(
    `SELECT s.real_name, s.admission_year, s.student_no, COUNT(DISTINCT w.id) AS works
       FROM students s
       JOIN work_members m ON m.student_id = s.user_id
       JOIN works w ON w.id = m.work_id AND w.status = 'approved'
      WHERE s.admission_year = ?
      GROUP BY s.user_id ORDER BY s.student_no`,
  )
    .bind(year)
    .all<{ real_name: string; admission_year: number; student_no: number; works: number }>();
  if (!students.length) throw new HTTPException(404, { message: "공개된 작품이 있는 기수가 아닙니다." });

  const { results: works } = await c.env.DB.prepare(
    `${CARD_SELECT}
      WHERE w.status = 'approved'
        AND w.id IN (SELECT m.work_id FROM work_members m JOIN students s2 ON s2.user_id = m.student_id
                      WHERE s2.admission_year = ?)
      ORDER BY w.grade_at_creation DESC, w.approved_at DESC`,
  )
    .bind(year)
    .all<CardRow>();

  return c.json({
    cohort: year,
    ...cohortStanding(year, schoolYear, settings),
    students: students.map((s) => ({
      code: studentCode(s.admission_year, s.student_no),
      name: staff ? s.real_name : publicName(s.real_name, s.admission_year, s.student_no),
      works: s.works,
    })),
    works: works.map((w) => toCard(w, staff)),
  });
});

/** 학생 개인 페이지: 학년별 타임라인 (공개 작품만) */
archiveRoutes.get("/students/:code{[0-9]{4}-[0-9]{1,3}}", async (c) => {
  const user: CurrentUser | null = c.get("user");
  const staff = isStaff(user);
  const { settings, schoolYear } = c.get("school");
  const [y, n] = c.req.param("code").split("-").map(Number);

  const s = await c.env.DB.prepare(
    `SELECT user_id, real_name, admission_year, student_no, base_admission_year, status_override
       FROM students WHERE admission_year = ? AND student_no = ?`,
  )
    .bind(y, n)
    .first<{
      user_id: number;
      real_name: string;
      admission_year: number;
      student_no: number;
      base_admission_year: number;
      status_override: StatusOverride;
    }>();
  const notFound = new HTTPException(404, { message: "공개된 작품이 있는 학생이 아닙니다." });
  if (!s) throw notFound;
  const self = user?.id === s.user_id;

  const { results: works } = await c.env.DB.prepare(
    `${CARD_SELECT}
      WHERE w.status = 'approved'
        AND w.id IN (SELECT work_id FROM work_members WHERE student_id = ?)
      ORDER BY w.grade_at_creation DESC, w.approved_at DESC`,
  )
    .bind(s.user_id)
    .all<CardRow>();
  // 공개 작품이 없는 학생은 명단이 드러나지 않도록 없는 것처럼 처리
  if (!works.length && !staff && !self) throw notFound;

  const count = (lists: string[][]) => {
    const m = new Map<string, number>();
    for (const l of lists) for (const t of l) m.set(t, (m.get(t) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, count: n }));
  };
  const cards = works.map((w) => toCard(w, staff));
  const standing = studentStanding(s.base_admission_year, s.status_override, schoolYear, settings);
  const firstApproved = works.reduce<string | null>((min, w) => (!min || w.approved_at < min ? w.approved_at : min), null);

  return c.json({
    code: studentCode(s.admission_year, s.student_no),
    name: staff || self ? s.real_name : publicName(s.real_name, s.admission_year, s.student_no),
    cohort: s.admission_year,
    status: standing.status,
    grade: standing.grade,
    isSelf: self,
    stats: {
      total: cards.length,
      firstApprovedAt: firstApproved,
      techTags: count(cards.map((w) => w.techTags)),
      aiTools: count(cards.map((w) => w.aiTools)),
    },
    works: cards,
  });
});
