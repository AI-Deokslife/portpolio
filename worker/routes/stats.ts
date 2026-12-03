import { Hono } from "hono";
import type { AppEnv } from "../env";
import { requireStaff } from "../auth";
import { studentStanding, type StatusOverride } from "../lib/school";
import { parseList } from "../works";

/** 통계 (교사용). year=학년도, 없으면 이번 학년도. year=all 이면 전체 기간 */
export const statsRoutes = new Hono<AppEnv>();

const top = (lists: string[][], n = 10) => {
  const count = new Map<string, number>();
  for (const list of lists) for (const raw of list) {
    const k = raw.trim();
    if (k) count.set(k, (count.get(k) ?? 0) + 1);
  }
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"))
    .slice(0, n)
    .map(([label, value]) => ({ label, value }));
};

statsRoutes.get("/admin/stats", async (c) => {
  requireStaff(c);
  const db = c.env.DB;
  const { schoolYear, settings } = c.get("school");
  const all = c.req.query("year") === "all";
  const year = all ? null : Number(c.req.query("year")) || schoolYear;
  const where = year ? "WHERE w.school_year_at_creation = ?" : "";
  const binds = year ? [year] : [];

  const [{ results: works }, { results: yearsRows }, { results: students }] = await Promise.all([
    db
      .prepare(
        `SELECT w.id, w.status, w.grade_at_creation AS grade, w.ai_tools, w.tech_tags, w.approved_at, w.created_by,
                os.admission_year AS cohort
           FROM works w JOIN students os ON os.user_id = w.owner_id ${where}`,
      )
      .bind(...binds)
      .all<{
        id: number;
        status: string;
        grade: number;
        ai_tools: string;
        tech_tags: string;
        approved_at: string | null;
        created_by: number | null;
        cohort: number;
      }>(),
    db.prepare("SELECT DISTINCT school_year_at_creation AS y FROM works ORDER BY y DESC").all<{ y: number }>(),
    db
      .prepare(
        `SELECT s.user_id, s.base_admission_year, s.status_override,
                (SELECT COUNT(*) FROM work_members m JOIN works w ON w.id = m.work_id
                  WHERE m.student_id = s.user_id AND w.status = 'approved' ${year ? "AND w.school_year_at_creation = ?" : ""}) AS approved
           FROM students s JOIN users u ON u.id = s.user_id WHERE u.is_active = 1`,
      )
      .bind(...binds)
      .all<{ user_id: number; base_admission_year: number; status_override: StatusOverride; approved: number }>(),
  ]);

  const approved = works.filter((w) => w.status === "approved");
  const byStatus = { draft: 0, pending: 0, approved: 0, rejected: 0 } as Record<string, number>;
  for (const w of works) byStatus[w.status] = (byStatus[w.status] ?? 0) + 1;

  const byGrade = Array.from({ length: settings.programYears }, (_, i) => ({
    label: `${i + 1}학년`,
    value: approved.filter((w) => w.grade === i + 1).length,
  }));

  const cohortCount = new Map<number, number>();
  for (const w of approved) cohortCount.set(w.cohort, (cohortCount.get(w.cohort) ?? 0) + 1);
  const byCohort = [...cohortCount.entries()].sort((a, b) => b[0] - a[0]).map(([k, v]) => ({ label: `${k}학번`, value: v }));

  // 월별 공개 수: 학년도(3월~다음 해 2월) 순서. 전체 기간이면 연도별
  let timeline: { label: string; value: number }[];
  if (year) {
    const start = settings.startMonth;
    timeline = Array.from({ length: 12 }, (_, i) => {
      const m = ((start - 1 + i) % 12) + 1;
      const y = m >= start ? year : year + 1;
      const key = `${y}-${String(m).padStart(2, "0")}`;
      return { label: `${m}월`, value: approved.filter((w) => w.approved_at?.startsWith(key)).length };
    });
  } else {
    const ys = [...new Set(yearsRows.map((r) => r.y))].sort((a, b) => a - b);
    timeline = ys.map((y) => ({ label: `${y}`, value: 0 }));
    const { results } = await db
      .prepare("SELECT school_year_at_creation AS y, COUNT(*) AS n FROM works WHERE status = 'approved' GROUP BY y")
      .all<{ y: number; n: number }>();
    for (const r of results) {
      const t = timeline.find((x) => x.label === `${r.y}`);
      if (t) t.value = r.n;
    }
  }

  // 참여율: 그 학년도 재학생 중 공개 작품(공동 포함)이 1개 이상인 학생 비율
  const targetYear = year ?? schoolYear;
  const enrolled = students.filter(
    (s) => studentStanding(s.base_admission_year, s.status_override, targetYear, settings).status === "enrolled",
  );
  const participation = {
    year: targetYear,
    enrolled: enrolled.length,
    withWork: enrolled.filter((s) => s.approved > 0).length,
    byGrade: Array.from({ length: settings.programYears }, (_, i) => {
      const g = enrolled.filter((s) => studentStanding(s.base_admission_year, s.status_override, targetYear, settings).grade === i + 1);
      return { label: `${i + 1}학년`, enrolled: g.length, withWork: g.filter((s) => s.approved > 0).length };
    }),
  };

  // 과제별 제출률 (학년도를 고른 경우)
  let assignments: { id: number; title: string; grade: number | null; isOpen: boolean; approved: number; total: number; target: number }[] = [];
  if (year) {
    const { results } = await db
      .prepare(
        `SELECT a.id, a.title, a.grade, a.is_open,
                (SELECT COUNT(DISTINCT m.student_id) FROM works w JOIN work_members m ON m.work_id = w.id WHERE w.assignment_id = a.id AND w.status = 'approved') AS approved,
                (SELECT COUNT(DISTINCT m.student_id) FROM works w JOIN work_members m ON m.work_id = w.id WHERE w.assignment_id = a.id) AS total
           FROM assignments a WHERE a.school_year = ? ORDER BY a.id`,
      )
      .bind(year)
      .all<{ id: number; title: string; grade: number | null; is_open: number; approved: number; total: number }>();
    assignments = results.map((a) => ({
      id: a.id,
      title: a.title,
      grade: a.grade,
      isOpen: !!a.is_open,
      approved: a.approved,
      total: a.total,
      target:
        a.grade == null
          ? enrolled.length
          : enrolled.filter((s) => studentStanding(s.base_admission_year, s.status_override, year, settings).grade === a.grade).length,
    }));
  }

  return c.json({
    schoolYear,
    year: year ?? "all",
    years: [...new Set([schoolYear, ...yearsRows.map((r) => r.y)])].sort((a, b) => b - a),
    totals: { works: works.length, ...byStatus, byTeacher: works.filter((w) => w.created_by).length },
    byGrade,
    byCohort,
    timeline,
    aiTools: top(approved.map((w) => parseList(w.ai_tools))),
    techTags: top(approved.map((w) => parseList(w.tech_tags))),
    participation,
    assignments,
  });
});
