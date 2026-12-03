import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../env";
import { isStaff } from "../env";
import { isMultiClass } from "../classes";
import { createSession, destroySession, requireUser } from "../auth";
import { hashPassword, validateNewPassword, verifyPassword } from "../lib/password";
import { body, str } from "../lib/validate";

const MAX_FAILS = 10;
const WINDOW_MS = 15 * 60 * 1000;
const LOGIN_FAILED = "아이디 또는 비밀번호가 올바르지 않습니다.";

export const authRoutes = new Hono<AppEnv>();

authRoutes.post("/login", async (c) => {
  const b = await body(c);
  const loginId = str(b.login_id, "아이디", { max: 30 });
  const password = str(b.password, "비밀번호", { max: 100 });
  const db = c.env.DB;
  const now = Date.now();

  const attempt = await db
    .prepare("SELECT fail_count, window_start FROM login_attempts WHERE login_id = ?")
    .bind(loginId)
    .first<{ fail_count: number; window_start: number }>();
  if (attempt && attempt.fail_count >= MAX_FAILS && now - attempt.window_start < WINDOW_MS) {
    throw new HTTPException(429, { message: "로그인 실패가 많아 15분 동안 잠겼습니다. 잠시 후 다시 시도하세요." });
  }

  const user = await db
    .prepare("SELECT id, password_hash, is_active FROM users WHERE login_id = ?")
    .bind(loginId)
    .first<{ id: number; password_hash: string; is_active: number }>();
  const ok = user ? await verifyPassword(password, user.password_hash) : false;
  if (!user || !ok) {
    if (!attempt || now - attempt.window_start >= WINDOW_MS) {
      await db
        .prepare(
          `INSERT INTO login_attempts (login_id, fail_count, window_start) VALUES (?, 1, ?)
           ON CONFLICT(login_id) DO UPDATE SET fail_count = 1, window_start = excluded.window_start`,
        )
        .bind(loginId, now)
        .run();
    } else {
      await db.prepare("UPDATE login_attempts SET fail_count = fail_count + 1 WHERE login_id = ?").bind(loginId).run();
    }
    throw new HTTPException(401, { message: LOGIN_FAILED });
  }
  if (!user.is_active) throw new HTTPException(403, { message: "사용이 중지된 계정입니다. 선생님께 문의하세요." });

  await db.prepare("DELETE FROM login_attempts WHERE login_id = ?").bind(loginId).run();
  await createSession(c, user.id);
  return c.json({ ok: true });
});

authRoutes.post("/logout", async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

authRoutes.get("/me", async (c) => {
  const user = c.get("user");
  const { schoolYear } = c.get("school");
  const multiClass = isStaff(user) ? await isMultiClass(c.env.DB, schoolYear) : false;
  return c.json({ user, schoolYear, multiClass });
});

authRoutes.post("/change-password", async (c) => {
  const user = requireUser(c, { allowPasswordChange: true });
  const b = await body(c);
  const current = str(b.current, "현재 비밀번호", { max: 100 });
  const next = str(b.next, "새 비밀번호", { max: 100 });
  const row = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?")
    .bind(user.id)
    .first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(current, row.password_hash))) {
    throw new HTTPException(400, { message: "현재 비밀번호가 올바르지 않습니다." });
  }
  const problem = validateNewPassword(next);
  if (problem) throw new HTTPException(400, { message: problem });
  if (next === current) throw new HTTPException(400, { message: "현재 비밀번호와 다른 비밀번호를 사용하세요." });

  await c.env.DB.prepare("UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?")
    .bind(await hashPassword(next), user.id)
    .run();
  // 다른 기기의 로그인은 끊고 지금 기기는 새 세션으로
  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
  await createSession(c, user.id);
  return c.json({ ok: true });
});

/* ---------- 최초 설정: 최고 관리자 만들기 ---------- */

authRoutes.get("/setup", async (c) => {
  const admin = await c.env.DB.prepare("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").first();
  return c.json({ needed: !admin, tokenConfigured: !!c.env.SETUP_TOKEN });
});

authRoutes.post("/setup", async (c) => {
  if (!c.env.SETUP_TOKEN) throw new HTTPException(400, { message: "SETUP_TOKEN이 설정되지 않았습니다." });
  const admin = await c.env.DB.prepare("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").first();
  if (admin) throw new HTTPException(400, { message: "이미 최고 관리자가 있습니다." });
  const b = await body(c);
  if (str(b.token, "설정 토큰", { max: 200 }) !== c.env.SETUP_TOKEN) {
    throw new HTTPException(403, { message: "설정 토큰이 올바르지 않습니다." });
  }
  const loginId = str(b.login_id, "아이디", { pattern: /^[A-Za-z0-9._-]{3,30}$/ });
  const name = str(b.name, "이름", { max: 30 });
  const password = str(b.password, "비밀번호", { max: 100 });
  const problem = validateNewPassword(password);
  if (problem) throw new HTTPException(400, { message: problem });

  const hash = await hashPassword(password);
  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO users (login_id, password_hash, role, must_change_password) VALUES (?, ?, 'admin', 0)",
    ).bind(loginId, hash),
    c.env.DB.prepare("INSERT INTO teachers (user_id, name) VALUES (last_insert_rowid(), ?)").bind(name),
  ]);
  return c.json({ ok: true });
});
