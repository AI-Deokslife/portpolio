import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import type { AppEnv, CurrentUser, Role } from "./env";
import { isStaff } from "./env";
import { randomToken, sha256Hex } from "./lib/password";
import { studentCode } from "./lib/mask";
import { currentSchoolYear, studentStanding, type SchoolSettings, type StatusOverride } from "./lib/school";

const COOKIE = "sid";
const SESSION_DAYS = 14;

export async function loadSettings(db: D1Database): Promise<SchoolSettings> {
  const { results } = await db.prepare("SELECT key, value FROM settings").all<{ key: string; value: string }>();
  const map = new Map(results.map((r) => [r.key, r.value]));
  return {
    programYears: Number(map.get("program_years") ?? 3) || 3,
    startMonth: Number(map.get("school_year_start_month") ?? 3) || 3,
  };
}

interface SessionRow {
  user_id: number;
  expires_at: number;
  login_id: string;
  role: Role;
  is_active: number;
  must_change_password: number;
  teacher_name: string | null;
  real_name: string | null;
  student_no: number | null;
  admission_year: number | null;
  base_admission_year: number | null;
  status_override: StatusOverride | null;
}

/** 모든 요청: 학년도 정보와 로그인 사용자를 불러온다 */
export const sessionMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const settings = await loadSettings(c.env.DB);
  const schoolYear = currentSchoolYear(settings);
  c.set("school", { settings, schoolYear });
  c.set("user", null);

  const sid = getCookie(c, COOKIE);
  if (sid) {
    const hashed = await sha256Hex(sid);
    const row = await c.env.DB.prepare(
      `SELECT s.user_id, s.expires_at, u.login_id, u.role, u.is_active, u.must_change_password,
              t.name AS teacher_name, st.real_name, st.student_no, st.admission_year,
              st.base_admission_year, st.status_override
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN teachers t ON t.user_id = u.id
         LEFT JOIN students st ON st.user_id = u.id
        WHERE s.id = ?`,
    )
      .bind(hashed)
      .first<SessionRow>();
    if (row && row.expires_at > Date.now() && row.is_active) {
      let student: CurrentUser["student"] = null;
      if (row.role === "student" && row.admission_year != null && row.student_no != null) {
        const standing = studentStanding(row.base_admission_year!, row.status_override ?? "auto", schoolYear, settings);
        student = {
          admissionYear: row.admission_year,
          studentNo: row.student_no,
          code: studentCode(row.admission_year, row.student_no),
          status: standing.status,
          grade: standing.grade,
          canWrite: standing.status === "enrolled",
        };
      }
      c.set("user", {
        id: row.user_id,
        loginId: row.login_id,
        role: row.role,
        mustChangePassword: !!row.must_change_password,
        name: row.teacher_name ?? row.real_name ?? row.login_id,
        student,
      });
    } else if (row) {
      await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(hashed).run();
    }
  }
  await next();
};

/** 상태를 바꾸는 요청은 사이트 화면에서 보낸 것만 받는다 (CSRF 방지) */
export const csrfMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && c.req.header("x-requested-with") !== "fetch") {
    throw new HTTPException(403, { message: "잘못된 요청입니다." });
  }
  await next();
};

export function requireUser(c: Context<AppEnv>, opts: { allowPasswordChange?: boolean } = {}): CurrentUser {
  const user = c.get("user");
  if (!user) throw new HTTPException(401, { message: "로그인이 필요합니다." });
  if (user.mustChangePassword && !opts.allowPasswordChange) {
    throw new HTTPException(403, { message: "비밀번호를 먼저 변경해 주세요." });
  }
  return user;
}

export function requireStaff(c: Context<AppEnv>): CurrentUser {
  const user = requireUser(c);
  if (!isStaff(user)) throw new HTTPException(403, { message: "교사만 사용할 수 있습니다." });
  return user;
}

export function requireAdmin(c: Context<AppEnv>): CurrentUser {
  const user = requireUser(c);
  if (user.role !== "admin") throw new HTTPException(403, { message: "최고 관리자만 사용할 수 있습니다." });
  return user;
}

export function requireStudentWriter(c: Context<AppEnv>): CurrentUser {
  const user = requireUser(c);
  if (user.role !== "student" || !user.student) throw new HTTPException(403, { message: "학생만 사용할 수 있습니다." });
  if (!user.student.canWrite) {
    throw new HTTPException(403, { message: "재학 중인 학생만 작품을 등록·수정할 수 있습니다." });
  }
  return user;
}

export async function createSession(c: Context<AppEnv>, userId: number): Promise<void> {
  const token = randomToken();
  const expires = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at < ?").bind(userId, Date.now()),
    c.env.DB.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)").bind(
      await sha256Hex(token),
      userId,
      expires,
    ),
  ]);
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
  const sid = getCookie(c, COOKIE);
  if (sid) await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(await sha256Hex(sid)).run();
  deleteCookie(c, COOKIE, { path: "/" });
}
